---------------------------- MODULE RequestLimits ----------------------------
(***************************************************************************)
(* Formal model of the account-level request gate in                      *)
(* packages/mcp/src/runtime/requestControl.ts / @115master/shared limits.  *)
(*                                                                         *)
(* One model tick is 100 ms. All account-level safety constants are        *)
(* multiples of 100 ms, so the model exactly represents the code's         *)
(* discrete timestamps (Date.now() in production, virtual clock in tests). *)
(*                                                                         *)
(* Modeled events, each one an indivisible RequestControl method:          *)
(*   Acquire(c, lane, write)  -> successful admission inside acquire()     *)
(*   Complete(c, outcome)     -> complete() / release() -> recordOutcome() *)
(*   Advance(t)               -> time passes; normalize() runs in withState *)
(*   ClearAuthentication      -> clearAuthentication()                     *)
(*                                                                         *)
(* Unmodeled details that only fail closed or affect queueing:             *)
(*   * 100 ms acquire polling and queueWaitMs timeout: they can only deny.  *)
(*   * Dead-owner PID cleanup: removing a stale permit never admits early. *)
(*   * Retry-After only lengthens a cooldown; model uses the 45 min floor.  *)
(*   * revision gating and byte-level payload/HTTP classification are       *)
(*     covered by requestControl.test.ts / requestPolicy tests.            *)
(***************************************************************************)

EXTENDS Naturals, FiniteSets

Max(a, b) == IF a > b THEN a ELSE b

CONSTANTS
  Clients,       \* concurrent request contexts (processes / tabs)
  ActiveLanes,   \* lanes the environment may use; subset of Lanes
  MaxTime,       \* bound on modeled ticks
  TimePoints,    \* observable ticks; Advance() may jump to a later one
  RequestBound,  \* bound on admissions in one run
  OutcomeSet,    \* outcomes the environment may return
  ConfiguredInterval \* configured base interval in ticks (clamped to HardMinInterval)

VARIABLE state

Lanes == {"business", "auth", "oss", "media"}
TaskLanes == {"business", "oss", "media"}

\* --- Code constants (100 ms ticks) ---------------------------------------
BaseInterval == 10                 \* 1000 ms default (1 req/s)
HardMinInterval == 2               \* 200 ms absolute floor (5 req/s)
CurrentInterval == Max(HardMinInterval, ConfiguredInterval)
MaxConcurrent == 1                 \* burst = 1, serialized account-wide
BreakerTicks == 27000              \* 45 min quiet for 429 / 770004 / 405
WafMinStop == 600                  \* 60 s minimum stop for 405 / WAF
DayTicks == 864000                 \* UTC day

\* --- Reference limits from the task prompt -------------------------------
RefQuiet == 27000                  \* 45 min (27000 ticks)
RefWafStop == 600                  \* at least 60 s (600 ticks)
RefPhaseA == 18000                 \* first 30 min of recovery at 4x
RefPhaseB == 36000                 \* second 30 min ends at 60 min (2x)
DailyBudgetLimit == 10000

NoneTime == 0 - 1

TotalActive(s) == Cardinality({c \in Clients : s.heldLane[c] # "none"})
ActiveLaneCount(s, l) == Cardinality({c \in Clients : s.heldLane[c] = l})

\* recoveryMultiplier(now, recoveredAt) in shared/request/limits.ts.
RecoveryMult(s, t) ==
  IF s.recoveredAt < 0 THEN 1
  ELSE IF t - s.recoveredAt < RefPhaseA THEN 4
  ELSE IF t - s.recoveredAt < RefPhaseB THEN 2
  ELSE 1

\* nextAdmissionTime(state, now) in requestControl.ts.
NextAllowed(s, t) ==
  IF s.lastStart < 0 THEN 0
  ELSE s.lastStart + CurrentInterval * RecoveryMult(s, t)

\* checkBlock + active/permit guards in acquire().
AdmitAllowed(s, c, l, write) ==
  /\ s.heldLane[c] = "none"
  /\ l \in ActiveLanes
  /\ ~(s.authentication # "none" /\ l # "auth")
  /\ (s.cooldownKind = "none" \/ (s.now >= s.cdUntil /\ ~write))
  /\ TotalActive(s) < MaxConcurrent
  /\ s.now >= NextAllowed(s, s.now)
  /\ s.dayAdmitSeq < DailyBudgetLimit

ApplyAdmit(s, c, l, write) ==
  LET seq == s.admitSeq + 1
      gotProbe == s.cooldownKind # "none"
      req == CurrentInterval * RecoveryMult(s, s.now)
      hasGap == s.prevStart >= 0
      actualGap == IF hasGap THEN s.now - s.prevStart ELSE 0
      recoveryRequired ==
        IF s.recoveredAt >= 0 /\ s.now - s.recoveredAt < RefPhaseA THEN 4 * CurrentInterval
        ELSE IF s.recoveredAt >= 0 /\ s.now - s.recoveredAt < RefPhaseB THEN 2 * CurrentInterval
        ELSE 0
      quietHit == s.lastRateAt >= 0 /\ s.now - s.lastRateAt < RefQuiet
      wafHit == s.lastWafAt >= 0 /\ s.now - s.lastWafAt < RefWafStop
      recHit == recoveryRequired > 0 /\ (~hasGap \/ actualGap < recoveryRequired)
      oneHit == hasGap /\ actualGap < BaseInterval
      twoHit == hasGap /\ actualGap < (BaseInterval \div 2)
      fiveHit == hasGap /\ actualGap < HardMinInterval
  IN [s EXCEPT
       !.heldLane = [s.heldLane EXCEPT ![c] = l],
       !.heldProbe = [s.heldProbe EXCEPT ![c] = gotProbe],
       !.prevStart = s.lastStart,
       !.lastStart = s.now,
       !.lastRequiredGap = req,
       !.admitSeq = seq,
       !.taskAdmitSeq = IF l \in TaskLanes THEN s.taskAdmitSeq + 1 ELSE s.taskAdmitSeq,
       !.dayAdmitSeq = s.dayAdmitSeq + 1,
       !.quietViolations = s.quietViolations + (IF quietHit THEN 1 ELSE 0),
       !.wafViolations = s.wafViolations + (IF wafHit THEN 1 ELSE 0),
       !.recoveryViolations = s.recoveryViolations + (IF recHit THEN 1 ELSE 0),
       !.oneViolations = s.oneViolations + (IF oneHit THEN 1 ELSE 0),
       !.twoViolations = s.twoViolations + (IF twoHit THEN 1 ELSE 0),
       !.fiveViolations = s.fiveViolations + (IF fiveHit THEN 1 ELSE 0)
     ]

\* recordOutcome(state, permit, outcome, now) in requestControl.ts.
ApplyOutcome(s, c, kind) ==
  LET probe == s.heldProbe[c]
      cleared == [s EXCEPT
                   !.heldLane = [s.heldLane EXCEPT ![c] = "none"],
                   !.heldProbe = [s.heldProbe EXCEPT ![c] = FALSE]]
  IN IF kind = "verify" \/ kind = "relogin"
     THEN [cleared EXCEPT
            !.authentication = kind,
            !.verifyTaskSeq = IF kind = "verify" THEN cleared.taskAdmitSeq ELSE cleared.verifyTaskSeq,
            !.cooldownKind = "none",
            !.cdUntil = 0,
            !.cdDur = 0,
            !.recoveredAt = NoneTime
          ]
     ELSE IF kind = "rate" \/ kind = "waf"
     THEN [cleared EXCEPT
            !.cooldownKind = kind,
            !.cdUntil = cleared.now + BreakerTicks,
            !.cdDur = BreakerTicks,
            !.recoveredAt = NoneTime,
            !.lastRateAt = IF kind = "rate" THEN cleared.now ELSE cleared.lastRateAt,
            !.lastWafAt = IF kind = "waf" THEN cleared.now ELSE cleared.lastWafAt
          ]
     ELSE IF probe /\ s.cooldownKind # "none"
     THEN IF kind = "success"
          THEN [cleared EXCEPT
                 !.cooldownKind = "none",
                 !.cdUntil = 0,
                 !.cdDur = 0,
                 !.recoveredAt = cleared.now
               ]
          ELSE [cleared EXCEPT
                 !.cdUntil = Max(cleared.cdUntil, cleared.now + cleared.cdDur)
               ]
     ELSE cleared

Advance(newNow) ==
  LET crossedDay == newNow - state.dayStart >= DayTicks
  IN [state EXCEPT
       !.now = newNow,
       !.dayStart = IF crossedDay THEN newNow ELSE state.dayStart,
       !.dayAdmitSeq = IF crossedDay THEN 0 ELSE state.dayAdmitSeq
     ]

\* --- Actions -------------------------------------------------------------
Init ==
  state = [
    now |-> 0,
    heldLane |-> [c \in Clients |-> "none"],
    heldProbe |-> [c \in Clients |-> FALSE],
    lastStart |-> NoneTime,
    prevStart |-> NoneTime,
    lastRequiredGap |-> 0,
    cooldownKind |-> "none",
    cdUntil |-> 0,
    cdDur |-> 0,
    recoveredAt |-> NoneTime,
    authentication |-> "none",
    verifyTaskSeq |-> 0,
    admitSeq |-> 0,
    taskAdmitSeq |-> 0,
    dayStart |-> 0,
    dayAdmitSeq |-> 0,
    lastRateAt |-> NoneTime,
    lastWafAt |-> NoneTime,
    quietViolations |-> 0,
    wafViolations |-> 0,
    recoveryViolations |-> 0,
    oneViolations |-> 0,
    twoViolations |-> 0,
    fiveViolations |-> 0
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
  \E t \in TimePoints : (state.now < t /\ t <= MaxTime /\ state' = Advance(t))

ClearAuthentication ==
  /\ state.authentication # "none"
  /\ state' = [state EXCEPT !.authentication = "none"]

AcquireStep == \E c \in Clients, l \in ActiveLanes, w \in BOOLEAN : Acquire(c, l, w)
CompleteStep == \E c \in Clients, k \in OutcomeSet : Complete(c, k)

Next ==
  \/ AcquireStep
  \/ CompleteStep
  \/ AdvanceStep
  \/ ClearAuthentication

Spec == Init /\ [][Next]_state

\* ---- Code contract invariants -------------------------------------------
ContractSerial == TotalActive(state) <= MaxConcurrent

ContractMinGap == state.prevStart < 0 \/ state.lastStart - state.prevStart >= HardMinInterval

ContractSpacing == state.prevStart < 0 \/ state.lastStart - state.prevStart >= state.lastRequiredGap

ContractCooldownGate ==
  state.cooldownKind = "none"
  \/ ((state.now < state.cdUntil => TotalActive(state) = 0)
      /\ (TotalActive(state) > 0 => state.cdUntil <= state.now))

ContractAuthGate ==
  \A c \in Clients :
    state.heldLane[c] # "none" /\ state.heldLane[c] # "auth"
      => state.authentication = "none"

ContractProbeNeedsCooldown ==
  \A c \in Clients :
    state.heldProbe[c] => state.cooldownKind # "none" /\ state.now >= state.cdUntil

ContractWafFloor ==
  state.cooldownKind = "waf" => state.cdDur >= RefWafStop

ContractBudget == state.dayAdmitSeq <= DailyBudgetLimit

\* ---- Reference limit properties (task prompt) ---------------------------
RefQuietPerLane == state.quietViolations = 0

RefGlobalQuiet == state.quietViolations = 0

RefGlobalWafStop == state.wafViolations = 0

RefVerifyStopsTasks ==
  state.authentication = "verify" => state.taskAdmitSeq <= state.verifyTaskSeq

RefSerial == TotalActive(state) <= 1

RefOnePerSecond == state.oneViolations = 0

RefTwoPerSecond == state.twoViolations = 0

RefFivePerSecond == state.fiveViolations = 0

RefRecoverySchedule == state.recoveryViolations = 0

RefDailyBudget == state.dayAdmitSeq <= DailyBudgetLimit

=============================================================================
