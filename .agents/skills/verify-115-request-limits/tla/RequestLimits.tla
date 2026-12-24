---------------------------- MODULE RequestLimits ----------------------------
(***************************************************************************)
(* Formal model of packages/mcp/src/runtime/requestControl.ts.             *)
(*                                                                         *)
(* One model tick is 500 ms. Every code timing constant in requestControl  *)
(* is a multiple of 500 ms, so the model is exact for the code's discrete  *)
(* timestamps (Date.now() in the real code, virtual clock in tests).       *)
(*                                                                         *)
(* Modeled events, each one an indivisible RequestControl method:          *)
(*   Acquire(c, lane, write)  -> the successful admission inside acquire() *)
(*   Complete(c, outcome)     -> complete() / release() -> recordOutcome() *)
(*   Advance(d)               -> time passes; normalize() runs as part of  *)
(*                               the next withState() observation          *)
(*   ClearAuthentication      -> clearAuthentication()                     *)
(*                                                                         *)
(* Unmodeled details, all either fail-closed or outside the admission      *)
(* promise (see features/request-limits.md):                               *)
(*   * queueWaitMs / 100 ms retry polling and 30 s timeout: timeout only   *)
(*     denies a request, so retries are modeled as repeated Acquire steps. *)
(*   * Crash / pid cleanup in normalize(): removing a dead permit frees    *)
(*     capacity, which never admits a request that the guards forbid.      *)
(*   * retryAfterMs from Retry-After only lengthens a cooldown; the model  *)
(*     uses the shorter window floor, so a violation without Retry-After   *)
(*     also holds with it.                                                 *)
(*   * authenticationRevision / businessRevision gating: covered by        *)
(*     packages/mcp/src/runtime/requestControl.test.ts, not by this model. *)
(***************************************************************************)

EXTENDS Naturals, FiniteSets, Sequences

CONSTANTS
  Clients,       \* set of concurrent request contexts (processes)
  ActiveLanes,   \* lanes the environment may use; subset of Lanes
  MaxTime,       \* bound on modeled ticks
  TimePoints,    \* observable ticks; Advance() may jump to a later one
  RequestBound,  \* bound on admissions in one run
  OutcomeSet     \* outcomes the environment may return

VARIABLE state

Lanes == {"business", "auth", "oss", "media"}
TaskLanes == {"business", "oss", "media"}

\* --- Code constants (packages/mcp/src/runtime/requestControl.ts) --------
\* 1 tick = 500 ms.
businessInterval == 1500 \div 500            \* 3
authInterval == 2000 \div 500                \* 4
writeInterval == 3000 \div 500               \* 6
recovery == 600000 \div 500                 \* 1200
clean == 1800000 \div 500                  \* 3600
rateWindows == <<60 * 2, 300 * 2, 900 * 2, 1800 * 2>>   \* <<120,600,1800,3600>>
wafWindows == <<300 * 2, 900 * 2, 1800 * 2>>            \* <<600,1800,3600>>
rateMaxStrike == 4
wafMaxStrike == 3

maxConcurrent == [l \in Lanes |->
  CASE l = "business" -> 1
    [] l = "auth" -> 1
    [] l = "oss" -> 2
    [] OTHER -> 4]

\* --- Reference limit constants from the task prompt -----------------------
RefQuiet == 45 * 60 * 2                      \* 45 min -> 5400 ticks
RefWafStop == 60 * 2                         \* at least 60 s -> 120 ticks
RefPhaseA == 30 * 60 * 2                     \* first 30 min -> 3600 ticks
RefPhaseB == 60 * 60 * 2                     \* second 30 min ends at 7200
DailyBudgetLimit == 10000

NoneTime == 0 - 1
Min(a, b) == IF a < b THEN a ELSE b
Max(a, b) == IF a > b THEN a ELSE b

\* A lane is recovering for recoveryMs after a probe succeeds.
IsRecovering(s, l, t) == s.recovered[l] /\ t - s.recoveredAt[l] < recovery

ActiveCount(s, l) == Cardinality({c \in Clients : s.heldLane[c] = l})
ProbeCount(s, l) == Cardinality({c \in Clients : s.heldLane[c] = l /\ s.heldProbe[c]})
TotalActive(s) == Cardinality({c \in Clients : s.heldLane[c] # "none"})

\* admissionTime(state, policy, now) in requestControl.ts.
NextAllowedTime(s, l, write) ==
  CASE l = "auth" ->
         IF s.lastAuth = NoneTime THEN 0 ELSE s.lastAuth + authInterval
    [] l = "business" ->
         LET slowdown == IF IsRecovering(s, "business", s.now) THEN 2 ELSE 1
             businessAt == IF s.lastBusiness = NoneTime
                           THEN 0
                           ELSE s.lastBusiness + businessInterval * slowdown
             writeAt == IF ~write \/ s.lastWrite = NoneTime
                        THEN 0
                        ELSE s.lastWrite + writeInterval * slowdown
         IN Max(businessAt, writeAt)
    [] OTHER -> 0

\* checkLane(state, policy, now, expectedRevision) minus revision check.
AdmitAllowed(s, c, l, write) ==
  /\ s.heldLane[c] = "none"
  /\ l \in ActiveLanes
  /\ ~(l = "business" /\ s.authentication # "none")
  /\ (s.cdKind[l] = "none"
        \/ (s.now >= s.cdUntil[l]
            /\ ~(l = "business" /\ write)
            /\ ActiveCount(s, l) = 0))
  /\ ActiveCount(s, l) < maxConcurrent[l]
  /\ s.now >= NextAllowedTime(s, l, write)

\* ---- Ghost observations for the contract and reference properties -------
\* Required gap for the next start on a lane under the code's own rules.
RequiredGap(s, l, write) ==
  CASE l = "business" ->
         (IF IsRecovering(s, "business", s.now) THEN 2 ELSE 1) * businessInterval
    [] l = "auth" -> authInterval
    [] OTHER -> 0

\* Reference recovery schedule: 4x base gap during the first 30 min after
\* recovery, 2x base gap during the second 30 min.
RecoveryPhase(s, t) ==
  IF s.gRecoveryAt["business"] < 0 THEN 0
  ELSE IF t - s.gRecoveryAt["business"] < RefPhaseA THEN 1
  ELSE IF t - s.gRecoveryAt["business"] < RefPhaseB THEN 2
  ELSE 0

RefRequiredGap(phase, write) ==
  IF phase = 1 THEN
    4 * (IF write THEN writeInterval ELSE businessInterval)
  ELSE IF phase = 2 THEN
    2 * (IF write THEN writeInterval ELSE businessInterval)
  ELSE 0

BadCooldownGate(s, l, write) ==
  s.cdKind[l] # "none"
  /\ (s.now < s.cdUntil[l]
      \/ (l = "business" /\ write)
      \/ ActiveCount(s, l) > 0)

ApplyAdmit(s, c, l, write) ==
  LET seq == s.admitSeq + 1
      slowdown == IF IsRecovering(s, "business", s.now) THEN 2 ELSE 1
      phase == IF l = "business" THEN RecoveryPhase(s, s.now) ELSE 0
      gotProbe == (s.cdKind[l] # "none")
      newLastStart == [s.lastStart EXCEPT ![l] = s.now]
      newPrevStart == [s.prevStart EXCEPT ![l] = s.lastStart[l]]
      newLastGap == [s.lastGap EXCEPT ![l] = RequiredGap(s, l, write)]
  IN [s EXCEPT
       !.heldLane = [s.heldLane EXCEPT ![c] = l],
       !.heldProbe = [s.heldProbe EXCEPT ![c] = gotProbe],
       !.lastBusiness = IF l = "business" THEN s.now ELSE s.lastBusiness,
       !.lastWrite = IF l = "business" /\ write THEN s.now ELSE s.lastWrite,
       !.lastAuth = IF l = "auth" THEN s.now ELSE s.lastAuth,
       !.admitSeq = seq,
       !.taskAdmitSeq = IF l \in TaskLanes THEN s.taskAdmitSeq + 1 ELSE s.taskAdmitSeq,
       !.startsA = s.startsA + 1,
       !.lastAdmitGlobalAt = s.now,
       !.lastAdmitGlobalSeq = seq,
       !.lastStart = newLastStart,
       !.prevStart = newPrevStart,
       !.lastGap = newLastGap,
       !.prevWriteStart = IF l = "business" /\ write THEN s.lastWrite ELSE s.prevWriteStart,
       !.lastWriteGap = IF l = "business" /\ write THEN writeInterval * slowdown ELSE s.lastWriteGap,
       !.lastAdmitAtLane = [s.lastAdmitAtLane EXCEPT ![l] = s.now],
       !.lastAdmitSeqLane = [s.lastAdmitSeqLane EXCEPT ![l] = seq],
       !.lastBizRefPhase = IF l = "business" THEN phase ELSE s.lastBizRefPhase,
       !.lastBizRefGap = IF l = "business" THEN RefRequiredGap(phase, write) ELSE s.lastBizRefGap,
       !.badCapacity = s.badCapacity
         + (IF ActiveCount(s, l) >= maxConcurrent[l] THEN 1 ELSE 0),
       !.badAuthGate = s.badAuthGate
         + (IF l = "business" /\ s.authentication # "none" THEN 1 ELSE 0),
       !.badCooldownGate = s.badCooldownGate
         + (IF BadCooldownGate(s, l, write) THEN 1 ELSE 0)
     ]

\* recordOutcome(state, permit, outcome, now) in requestControl.ts.
ApplyOutcome(s, c, kind) ==
  LET l == s.heldLane[c]
      probe == s.heldProbe[c]
      extendProbeCooldown(st) ==
        IF probe /\ st.cdKind[l] # "none"
        THEN [st EXCEPT
               !.cdUntil = [st.cdUntil EXCEPT ![l] = Max(st.cdUntil[l], st.now + st.cdDur[l])]]
        ELSE st
      cleared == [s EXCEPT
        !.heldLane = [s.heldLane EXCEPT ![c] = "none"],
        !.heldProbe = [s.heldProbe EXCEPT ![c] = FALSE]]
  IN IF kind = "verify" \/ kind = "relogin"
     THEN LET authed == [cleared EXCEPT
              !.authentication = kind,
              !.authEventSeq = s.admitSeq,
              !.taskEventSeq = IF kind = "verify" THEN s.taskAdmitSeq ELSE s.taskEventSeq]
          IN extendProbeCooldown(authed)
  ELSE IF kind = "rate" \/ kind = "waf"
     THEN LET isRate == (kind = "rate")
              windows == IF isRate THEN rateWindows ELSE wafWindows
              maxStrike == IF isRate THEN rateMaxStrike ELSE wafMaxStrike
              oldStrike == IF isRate THEN s.strikesRate[l] ELSE s.strikesWaf[l]
              strike == Min(oldStrike + 1, maxStrike)
              oldGhostStrike == IF isRate THEN s.gRateStrikes[l] ELSE s.gWafStrikes[l]
              ghostStrike == Min(oldGhostStrike + 1, maxStrike)
              until == s.now + windows[strike]
              ghostUntil == s.now + windows[ghostStrike]
              replace == s.cdKind[l] = "none" \/ until >= s.cdUntil[l]
              newKind == IF replace THEN kind ELSE s.cdKind[l]
              newUntil == IF replace THEN until ELSE s.cdUntil[l]
              newDuration == IF replace THEN until - s.now ELSE s.cdDur[l]
              newFloor == Max(s.cooldownFloor[l], ghostUntil)
          IN [cleared EXCEPT
               !.strikesRate = IF isRate THEN [s.strikesRate EXCEPT ![l] = strike] ELSE s.strikesRate,
               !.strikesWaf = IF isRate THEN s.strikesWaf ELSE [s.strikesWaf EXCEPT ![l] = strike],
               !.gRateStrikes = IF isRate THEN [s.gRateStrikes EXCEPT ![l] = ghostStrike] ELSE s.gRateStrikes,
               !.gWafStrikes = IF isRate THEN s.gWafStrikes ELSE [s.gWafStrikes EXCEPT ![l] = ghostStrike],
               !.cdKind = [s.cdKind EXCEPT ![l] = newKind],
               !.cdUntil = [s.cdUntil EXCEPT ![l] = newUntil],
               !.cdDur = [s.cdDur EXCEPT ![l] = newDuration],
               !.recovered = [s.recovered EXCEPT ![l] = FALSE],
               !.cooldownFloor = [s.cooldownFloor EXCEPT ![l] = newFloor],
               !.rateAtGlobal = IF isRate THEN s.now ELSE s.rateAtGlobal,
               !.rateSeqGlobal = IF isRate THEN s.admitSeq ELSE s.rateSeqGlobal,
               !.wafAtGlobal = IF isRate THEN s.wafAtGlobal ELSE s.now,
               !.wafSeqGlobal = IF isRate THEN s.wafSeqGlobal ELSE s.admitSeq,
               !.rateAtLane = IF isRate THEN [s.rateAtLane EXCEPT ![l] = s.now] ELSE s.rateAtLane,
               !.rateSeqLane = IF isRate THEN [s.rateSeqLane EXCEPT ![l] = s.admitSeq] ELSE s.rateSeqLane
             ]
     ELSE IF probe /\ s.cdKind[l] # "none"
     THEN IF kind = "success"
          THEN [cleared EXCEPT
                 !.cdKind = [s.cdKind EXCEPT ![l] = "none"],
                 !.cdUntil = [s.cdUntil EXCEPT ![l] = 0],
                 !.cdDur = [s.cdDur EXCEPT ![l] = 0],
                 !.recovered = [s.recovered EXCEPT ![l] = TRUE],
                 !.recoveredAt = [s.recoveredAt EXCEPT ![l] = s.now],
                 !.gRecoveryAt = [s.gRecoveryAt EXCEPT ![l] = s.now],
                 !.cooldownFloor = [s.cooldownFloor EXCEPT ![l] = 0]
               ]
          ELSE extendProbeCooldown(cleared)
     ELSE cleared

Advance(newNow) ==
  LET expired(l) == state.recovered[l] /\ newNow - state.recoveredAt[l] >= clean
  IN [state EXCEPT
       !.now = newNow,
       !.startsA = 0,
       !.startsB = IF newNow = state.now + 1 THEN state.startsA ELSE 0,
       !.strikesRate = [l \in Lanes |-> IF expired(l) THEN 0 ELSE state.strikesRate[l]],
       !.strikesWaf = [l \in Lanes |-> IF expired(l) THEN 0 ELSE state.strikesWaf[l]],
       !.gRateStrikes = [l \in Lanes |-> IF expired(l) THEN 0 ELSE state.gRateStrikes[l]],
       !.gWafStrikes = [l \in Lanes |-> IF expired(l) THEN 0 ELSE state.gWafStrikes[l]],
       !.cooldownFloor = [l \in Lanes |-> IF expired(l) THEN 0 ELSE state.cooldownFloor[l]],
       !.recovered = [l \in Lanes |-> IF expired(l) THEN FALSE ELSE state.recovered[l]]
     ]

\* --- Actions -------------------------------------------------------------
Init ==
  state = [
    now |-> 0,
    heldLane |-> [c \in Clients |-> "none"],
    heldProbe |-> [c \in Clients |-> FALSE],
    strikesRate |-> [l \in Lanes |-> 0],
    strikesWaf |-> [l \in Lanes |-> 0],
    cdKind |-> [l \in Lanes |-> "none"],
    cdUntil |-> [l \in Lanes |-> 0],
    cdDur |-> [l \in Lanes |-> 0],
    recovered |-> [l \in Lanes |-> FALSE],
    recoveredAt |-> [l \in Lanes |-> 0],
    lastBusiness |-> NoneTime,
    lastWrite |-> NoneTime,
    lastAuth |-> NoneTime,
    authentication |-> "none",
    admitSeq |-> 0,
    taskAdmitSeq |-> 0,
    authEventSeq |-> 0,
    taskEventSeq |-> 0,
    startsA |-> 0,
    startsB |-> 0,
    lastAdmitGlobalAt |-> NoneTime,
    lastAdmitGlobalSeq |-> 0,
    lastStart |-> [l \in Lanes |-> NoneTime],
    prevStart |-> [l \in Lanes |-> NoneTime],
    lastGap |-> [l \in Lanes |-> 0],
    prevWriteStart |-> NoneTime,
    lastWriteGap |-> 0,
    lastAdmitAtLane |-> [l \in Lanes |-> NoneTime],
    lastAdmitSeqLane |-> [l \in Lanes |-> 0],
    lastBizRefPhase |-> 0,
    lastBizRefGap |-> 0,
    gRateStrikes |-> [l \in Lanes |-> 0],
    gWafStrikes |-> [l \in Lanes |-> 0],
    gRecoveryAt |-> [l \in Lanes |-> NoneTime],
    cooldownFloor |-> [l \in Lanes |-> 0],
    rateAtGlobal |-> NoneTime,
    rateSeqGlobal |-> 0,
    wafAtGlobal |-> NoneTime,
    wafSeqGlobal |-> 0,
    rateAtLane |-> [l \in Lanes |-> NoneTime],
    rateSeqLane |-> [l \in Lanes |-> 0],
    badCapacity |-> 0,
    badAuthGate |-> 0,
    badCooldownGate |-> 0,
    lastBusinessAdmitAuth |-> "none"
  ]

Acquire(c, l, write) ==
  /\ c \in Clients
  /\ l \in ActiveLanes
  /\ write \in BOOLEAN
  /\ state.admitSeq < RequestBound
  /\ AdmitAllowed(state, c, l, write)
  /\ state' = ApplyAdmit(state, c, l, write)

Complete(c, kind) ==
  /\ c \in Clients
  /\ kind \in OutcomeSet
  /\ state.heldLane[c] # "none"
  /\ state' = ApplyOutcome(state, c, kind)

AdvanceStep ==
  \E t \in TimePoints :
    (state.now < t /\ t <= MaxTime /\ state' = Advance(t))

ClearAuthentication ==
  /\ state.authentication # "none"
  /\ state' = [state EXCEPT !.authentication = "none"]

AcquireStep ==
  \E c \in Clients, l \in ActiveLanes, w \in BOOLEAN : Acquire(c, l, w)

CompleteStep ==
  \E c \in Clients, k \in OutcomeSet : Complete(c, k)

Next ==
  \/ AcquireStep
  \/ CompleteStep
  \/ AdvanceStep
  \/ ClearAuthentication

Spec == Init /\ [][Next]_state

\* ---- Contract properties (the code as written) --------------------------
ContractLaneCap == \A l \in Lanes : ActiveCount(state, l) <= maxConcurrent[l]

ContractCapacityGate == state.badCapacity = 0

ContractAuthGate == state.badAuthGate = 0

ContractCooldownGate == state.badCooldownGate = 0

ContractBusinessAdmitAuth == state.lastBusinessAdmitAuth = "none"

ContractBusinessSpacing ==
  \A l \in Lanes :
    (state.lastStart[l] >= 0 /\ state.prevStart[l] >= 0)
      => state.lastStart[l] - state.prevStart[l] >= state.lastGap[l]

ContractWriteSpacing ==
  (state.lastWrite >= 0 /\ state.prevWriteStart >= 0)
    => state.lastWrite - state.prevWriteStart >= state.lastWriteGap

ContractProbeSingle == \A l \in Lanes : ProbeCount(state, l) <= 1

ContractProbeNeedsCooldown ==
  \A c \in Clients : state.heldProbe[c] => state.cdKind[state.heldLane[c]] # "none"

ContractCooldownFloor ==
  \A l \in Lanes :
    (state.cdKind[l] # "none" => state.cdUntil[l] >= state.cooldownFloor[l])
    /\ (state.cdKind[l] = "none" => state.cooldownFloor[l] = 0)

ContractClean ==
  \A l \in Lanes : state.recovered[l] => state.now - state.recoveredAt[l] < clean

\* ---- Reference limit properties (from the task prompt) ------------------
RefQuietPerLane ==
  \A l \in Lanes :
    state.rateSeqLane[l] > 0 =>
      (state.lastAdmitSeqLane[l] <= state.rateSeqLane[l]
        \/ state.lastAdmitAtLane[l] - state.rateAtLane[l] >= RefQuiet)

RefGlobalQuiet ==
  state.rateSeqGlobal > 0 =>
    (state.lastAdmitGlobalSeq <= state.rateSeqGlobal
      \/ state.lastAdmitGlobalAt - state.rateAtGlobal >= RefQuiet)

RefGlobalWafStop ==
  state.wafSeqGlobal > 0 =>
    (state.lastAdmitGlobalSeq <= state.wafSeqGlobal
      \/ state.lastAdmitGlobalAt - state.wafAtGlobal >= RefWafStop)

RefVerifyStopsTasks ==
  state.authentication = "verify" => state.taskAdmitSeq <= state.taskEventSeq

RefSerial == TotalActive(state) <= 1

RefOnePerSecond == state.startsA + state.startsB <= 1

RefTwoPerSecond == state.startsA + state.startsB <= 2

RefFivePerSecond == state.startsA + state.startsB <= 5

RefRecoverySchedule ==
  state.lastBizRefPhase > 0 /\ state.lastStart["business"] >= 0 /\ state.prevStart["business"] >= 0
    => state.lastStart["business"] - state.prevStart["business"] >= state.lastBizRefGap

RefDailyBudget == state.admitSeq <= DailyBudgetLimit

=============================================================================
