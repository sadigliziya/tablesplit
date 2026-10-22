#!/usr/bin/env bash
# Fires parallel requests at the same resource and proves exactly one wins:
#  1. 25 guests claim the same exclusive unit at once (plus duplicates from one guest).
#  2. 10 staff sessions record a cash payment for the full open amount at once.
set -euo pipefail
q() { psql -qtAX -v ON_ERROR_STOP=1 "$@"; }
as_anon="set role anon; select test.act('anon');"
as_staff="set role authenticated; select test.act('authenticated', '00000000-0000-0000-0000-0000000000a2');"

q -c "update public.rate_limits set count = 0" >/dev/null  # earlier tests share one client IP
rid=$(q -c "select id from public.restaurants where name = 'Resto A'")
tid=$(q -c "select id from public.tables where restaurant_id = '$rid' and label = 'Table 3'")
code=$(q -c "select code from public.tables where id = '$tid'")
bid=$(q -c "$as_staff select open_bill('$tid');" | tail -1)
item=$(q -c "$as_staff select add_bill_item('$bid', 'Contested dish', 2500, 1, 1900);" | tail -1)

tokens=()
for i in $(seq 1 25); do
  tokens+=("$(q -c "$as_anon select join_table('$code', 'G$i') ->> 'guestToken';" | tail -1)")
done

pids=()
for t in "${tokens[@]}" "${tokens[0]}" "${tokens[0]}"; do
  q -c "$as_anon select claim_item('$code', '$t', '$item', 0, false);" >/dev/null 2>&1 &
  pids+=($!)
done
for p in "${pids[@]}"; do wait "$p" || true; done
n=$(q -c "select count(*) from public.claims where item_id = '$item'")
[ "$n" = "1" ] || { echo "FAIL concurrency: expected exactly 1 claim, got $n"; exit 1; }
echo "PASS concurrency: 27 parallel exclusive claims → exactly 1 winner"

pids=()
for i in $(seq 1 10); do
  q -c "$as_staff select record_external_payment('$bid', 2500, 'cash');" >/dev/null 2>&1 &
  pids+=($!)
done
for p in "${pids[@]}"; do wait "$p" || true; done
n=$(q -c "select count(*) from public.payments where bill_id = '$bid' and status = 'succeeded'")
paid=$(q -c "select paid from app.bill_money('$bid')")
[ "$n" = "1" ] && [ "$paid" = "2500" ] || { echo "FAIL concurrency: $n payments, paid=$paid"; exit 1; }
echo "PASS concurrency: 10 parallel full-amount payments → exactly 1 succeeded, no over-collection"
