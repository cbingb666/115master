(module
  (memory (export "memory") 1 1)

  ;; Find 00 00 01 within [start,end), returning the byte offset of 01 or -1.
  (func (export "find") (param $start i32) (param $end i32) (result i32)
    (local $matches i32)
    (local $zero v128)
    (local $one v128)
    (local.set $zero (i8x16.splat (i32.const 0)))
    (local.set $one (i8x16.splat (i32.const 1)))
    (block $vector_done
      (loop $vector
        ;; The third vector read starts two bytes beyond the first.
        (br_if $vector_done (i32.gt_u (i32.add (local.get $start) (i32.const 18)) (local.get $end)))
        (local.set $matches
          (i8x16.bitmask
            (v128.and
              (v128.and
                (i8x16.eq (v128.load align=1 (local.get $start)) (local.get $zero))
                (i8x16.eq (v128.load offset=1 align=1 (local.get $start)) (local.get $zero)))
              (i8x16.eq (v128.load offset=2 align=1 (local.get $start)) (local.get $one)))))
        (if (local.get $matches)
          (then (return (i32.add (i32.add (local.get $start) (i32.ctz (local.get $matches))) (i32.const 2)))))
        (local.set $start (i32.add (local.get $start) (i32.const 16)))
        (br $vector)))
    (block $scalar_done
      (loop $scalar
        (br_if $scalar_done (i32.ge_u (i32.add (local.get $start) (i32.const 2)) (local.get $end)))
        (if (i32.eqz (i32.load8_u (local.get $start)))
          (then (if (i32.eqz (i32.load8_u offset=1 (local.get $start)))
            (then (if (i32.eq (i32.load8_u offset=2 (local.get $start)) (i32.const 1))
              (then (return (i32.add (local.get $start) (i32.const 2)))))))))
        (local.set $start (i32.add (local.get $start) (i32.const 1)))
        (br $scalar)))
    (i32.const -1)))
