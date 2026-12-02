# Bench suite

- machine: `{"platform":"darwin","release":"27.2.0","arch":"arm64","nproc":12,"cpu":"Apple M4 Pro","mem_gb":24,"node":"v24.22.1","loadavg":[6.68,11.55,10.69],"at":"2026-12-02T01:32:15.774Z","top":["117.7 mediaanalysisd","64.1 node","57.1 OrbStack Helper","8.5 Terminal","4.3 Activity Monitor","3.5 plugin-container","3.1 fseventsd","2.5 sysmond"],"containers":["x-workers-bench","quirky_bouman","quirky_goldwasser","haraka-v4-s-auth-ldap-haraka-v4-47157-6ca722","c-clients-mailpit","supabase_db_DealSync","supabase_storage_DealSync","supabase_rest_DealSync","supabase_inbucket_DealSync","supabase_auth_DealSync","supabase_kong_DealSync","api-postgres-1","logto","postgres","thirsty_pare"]}`
- machine: `{"platform":"darwin","release":"27.2.0","arch":"arm64","nproc":12,"cpu":"Apple M4 Pro","mem_gb":24,"node":"v24.22.1","loadavg":[4.64,4.57,5.81],"at":"2026-12-02T02:06:36.198Z","top":["211.6 OrbStack Helper","8.6 Activity Monitor","2.7 OrbStack","2.2 plugin-container","2.0 fseventsd","1.3 claude","1.2 Finder","1.1 mds"],"containers":["x-workers-bench","quirky_bouman","quirky_goldwasser","haraka-v4-s-auth-ldap-haraka-v4-47157-6ca722","c-clients-mailpit","supabase_db_DealSync","supabase_storage_DealSync","supabase_rest_DealSync","supabase_inbucket_DealSync","supabase_auth_DealSync","supabase_kong_DealSync","api-postgres-1","logto","postgres","thirsty_pare"]}`

| area | scenario | metric | v3 | v4 |
| --- | --- | --- | --- | --- |
| smtp | 2k-lockstep-c50 | msgs_per_s | 5667 (4125–6209, n=5) | 11695 (11243–13782, n=5) |
| smtp | 2k-lockstep-c50 | cpu_ms_per_msg | 0.194 (0.174–0.237, n=5) | 0.097 (0.083–0.102, n=5) |
| smtp | 2k-lockstep-c50 | p99_ms | 14.62 (13.11–35.04, n=5) | 8.09 (6.98–8.55, n=5) |
| smtp | 2k-lockstep-c50 | eld_p99_ms | 3.06 (2.62–20.69, n=5) | 3.34 (2.53–9.09, n=5) |
| smtp | 2k-lockstep-c50 | rss_max_mb | 288 (268–299, n=5) | 473 (450–475, n=5) |
| smtp | 2k-lockstep-c50 | loadavg_1m | 5.90 (3.65–15.97, n=5) | 5.17 (3.78–14.93, n=5) |
| smtp | 2k-pipelined-c50 | msgs_per_s | 6070 (6006–6369, n=5) | 15539 (15082–16426, n=5) |
| smtp | 2k-pipelined-c50 | cpu_ms_per_msg | 0.178 (0.171–0.180, n=5) | 0.075 (0.072–0.077, n=5) |
| smtp | 2k-pipelined-c50 | p99_ms | 10.99 (10.71–11.49, n=5) | 6.09 (6.00–7.08, n=5) |
| smtp | 2k-pipelined-c50 | eld_p99_ms | 4.81 (4.43–7.66, n=5) | 4.02 (3.24–5.07, n=5) |
| smtp | 2k-pipelined-c50 | rss_max_mb | 280 (274–293, n=5) | 464 (454–485, n=5) |
| smtp | 2k-pipelined-c50 | loadavg_1m | 5.87 (4.06–13.71, n=5) | 6.04 (4.08–11.99, n=5) |
| smtp | 2k-1msg-c50 | msgs_per_s | 3482 (3468–3723, n=5) | 6511 (6447–7115, n=5) |
| smtp | 2k-1msg-c50 | cpu_ms_per_msg | 0.305 (0.290–0.310, n=5) | 0.176 (0.161–0.179, n=5) |
| smtp | 2k-1msg-c50 | p99_ms | 6.50 (6.05–7.01, n=5) | 3.52 (2.96–6.54, n=5) |
| smtp | 2k-1msg-c50 | eld_p99_ms | 2.11 (2.05–3.12, n=5) | 2.53 (2.39–5.62, n=5) |
| smtp | 2k-1msg-c50 | rss_max_mb | 286 (278–290, n=5) | 477 (441–483, n=5) |
| smtp | 2k-1msg-c50 | loadavg_1m | 5.76 (4.15–10.99, n=5) | 5.64 (4.01–9.86, n=5) |
| smtp | 100k-c50 | msgs_per_s | 1561 (1135–1665, n=5) | 8093 (7138–8685, n=5) |
| smtp | 100k-c50 | cpu_ms_per_msg | 0.789 (0.746–0.798, n=5) | 0.179 (0.172–0.205, n=5) |
| smtp | 100k-c50 | p99_ms | 50.93 (42.17–162, n=5) | 13.56 (11.70–14.93, n=5) |
| smtp | 100k-c50 | eld_p99_ms | 10.59 (9.25–154, n=5) | 4.11 (3.45–17.10, n=5) |
| smtp | 100k-c50 | rss_max_mb | 390 (365–413, n=5) | 470 (440–477, n=5) |
| smtp | 100k-c50 | loadavg_1m | 5.67 (4.05–8.85, n=5) | 5.44 (3.98–7.87, n=5) |
| smtp | 5m-c10 | msgs_per_s | 43.93 (36.09–46.03, n=5) | 453 (255–470, n=5) |
| smtp | 5m-c10 | cpu_ms_per_msg | 26.91 (25.67–29.66, n=5) | 4.33 (4.18–5.46, n=5) |
| smtp | 5m-c10 | p99_ms | 327 (307–491, n=5) | 34.33 (31.99–123, n=5) |
| smtp | 5m-c10 | eld_p99_ms | 55.73 (40.66–152, n=5) | 5.17 (4.62–45.44, n=5) |
| smtp | 5m-c10 | rss_max_mb | 500 (417–537, n=5) | 510 (482–534, n=5) |
| smtp | 5m-c10 | loadavg_1m | 7.52 (4.75–16.03, n=5) | 6.32 (4.07–9.03, n=5) |
| smtp | starttls-1msg-c50 | msgs_per_s | 1776 (1227–1911, n=5) | 2529 (1454–2721, n=5) |
| smtp | starttls-1msg-c50 | cpu_ms_per_msg | 0.719 (0.663–0.869, n=5) | 0.440 (0.409–0.543, n=5) |
| smtp | starttls-1msg-c50 | p99_ms | 8.31 (7.43–22.72, n=5) | 6.26 (4.98–72.29, n=5) |
| smtp | starttls-1msg-c50 | eld_p99_ms | 2.78 (2.44–11.27, n=5) | 2.55 (2.08–63.60, n=5) |
| smtp | starttls-1msg-c50 | rss_max_mb | 270 (250–297, n=5) | 462 (416–482, n=5) |
| smtp | starttls-1msg-c50 | loadavg_1m | 5.45 (4.03–15.50, n=5) | 6.02 (3.56–16.66, n=5) |
| smtp | idle-5000 | rss_per_conn_kb | 18.25 (16.47–19.06, n=5) | 22.74 (17.40–24.29, n=5) |
| smtp | idle-5000 | loadavg_1m | 6.41 (3.55–15.93, n=5) | 6.06 (4.13–16.03, n=5) |
| smtp | 2k-c50-noop50 | msgs_per_s | 3199 (2857–3264, n=5) | 7199 (6601–7400, n=5) |
| smtp | 2k-c50-noop50 | cpu_ms_per_msg | 0.348 (0.338–0.366, n=5) | 0.152 (0.148–0.166, n=5) |
| smtp | 2k-c50-noop50 | p99_ms | 23.28 (21.44–23.64, n=5) | 13.59 (12.96–14.59, n=5) |
| smtp | 2k-c50-noop50 | eld_p99_ms | 5.61 (4.91–7.29, n=5) | 2.58 (2.10–4.43, n=5) |
| smtp | 2k-c50-noop50 | rss_max_mb | 274 (270–290, n=5) | 489 (471–505, n=5) |
| smtp | 2k-c50-noop50 | loadavg_1m | 5.81 (3.88–13.41, n=5) | 5.77 (3.52–15.13, n=5) |
| smtp | 2k-c50-realistic | msgs_per_s | 1846 (1455–1974, n=5) | 3437 (3285–3813, n=5) |
| smtp | 2k-c50-realistic | cpu_ms_per_msg | 0.653 (0.612–0.660, n=5) | 0.418 (0.392–0.444, n=5) |
| smtp | 2k-c50-realistic | p99_ms | 44.03 (42.35–74.29, n=5) | 29.53 (28.09–31.48, n=5) |
| smtp | 2k-c50-realistic | eld_p99_ms | 12.33 (9.25–14.46, n=5) | 8.89 (7.68–14.71, n=5) |
| smtp | 2k-c50-realistic | rss_max_mb | 331 (315–337, n=5) | 452 (425–462, n=5) |
| smtp | 2k-c50-realistic | loadavg_1m | 5.95 (3.28–10.56, n=5) | 5.74 (3.32–11.96, n=5) |
| outbound | fs-queue | msgs_per_s | 2546 (1351–3326, n=5) | 827 (789–935, n=5) |
| outbound | fs-queue | cpu_ms_per_msg | 0.590 (0.525–0.670, n=5) | 0.960 (0.705–1.28, n=5) |
| outbound | fs-queue-nofsync | msgs_per_s |  | 6629 (6211–7119, n=5) |
| outbound | fs-queue-nofsync | cpu_ms_per_msg |  | 0.317 (0.300–0.337, n=5) |
| outbound | memory-queue | msgs_per_s |  | 5522 (5220–5854, n=5) |
| outbound | memory-queue | cpu_ms_per_msg |  | 0.212 (0.210–0.248, n=5) |
| mailbox | 1-account | delivered_msgs_per_s |  | 264 (169–276, n=5) |
| mailbox | 1-account | smtp_msgs_per_s |  | 331 (292–349, n=5) |
| mailbox | 1-account | cpu_ms_per_msg |  | 2.08 (1.86–2.63, n=5) |
| mailbox | 1-account | drain_ms |  | 2925 (2512–7190, n=5) |
| mailbox | 1-account | errors |  | 0.000 (0.000–0.000, n=5) |
| mailbox | 1-account-queue-nofsync | delivered_msgs_per_s |  | 985 (331–1069, n=5) |
| mailbox | 1-account-queue-nofsync | smtp_msgs_per_s |  | 2099 (857–2308, n=5) |
| mailbox | 1-account-queue-nofsync | cpu_ms_per_msg |  | 1.42 (1.37–1.94, n=5) |
| mailbox | 1-account-queue-nofsync | drain_ms |  | 13174 (9662–20074, n=5) |
| mailbox | 1-account-queue-nofsync | errors |  | 0.000 (0.000–0.000, n=5) |
| mailbox | 8-account | delivered_msgs_per_s |  | 186 (163–230, n=5) |
| mailbox | 8-account | smtp_msgs_per_s |  | 260 (237–308, n=5) |
| mailbox | 8-account | cpu_ms_per_msg |  | 2.88 (2.63–3.25, n=5) |
| mailbox | 8-account | drain_ms |  | 3328 (3176–8902, n=5) |
| mailbox | 8-account | errors |  | 0.000 (0.000–0.000, n=5) |
| mailbox | 8-account-queue-nofsync | delivered_msgs_per_s |  | 946 (344–1194, n=5) |
| mailbox | 8-account-queue-nofsync | smtp_msgs_per_s |  | 1986 (665–3015, n=5) |
| mailbox | 8-account-queue-nofsync | cpu_ms_per_msg |  | 1.46 (1.28–1.71, n=5) |
| mailbox | 8-account-queue-nofsync | drain_ms |  | 12880 (9331–17806, n=5) |
| mailbox | 8-account-queue-nofsync | errors |  | 0.000 (0.000–0.000, n=5) |
| imap | select | wall_ms |  | 13.19 (12.32–13.66, n=5) |
| imap | select | cpu_ms |  | 13.30 (12.37–13.89, n=5) |
| imap | select | block_ms |  | 7.36 (6.69–7.54, n=5) |
| imap | select-rev2 | wall_ms |  | 12.30 (12.06–12.42, n=5) |
| imap | select-rev2 | cpu_ms |  | 12.38 (12.03–12.60, n=5) |
| imap | select-rev2 | block_ms |  | 6.61 (6.48–6.81, n=5) |
| imap | examine | wall_ms |  | 12.87 (12.65–13.18, n=5) |
| imap | examine | cpu_ms |  | 13.03 (12.56–13.48, n=5) |
| imap | examine | block_ms |  | 7.14 (6.83–7.38, n=5) |
| imap | status | wall_ms |  | 8.22 (7.98–8.74, n=5) |
| imap | status | cpu_ms |  | 8.40 (7.96–8.81, n=5) |
| imap | status | block_ms |  | 7.03 (6.81–7.47, n=5) |
| imap | fetch-flags | wall_ms |  | 235 (229–1833, n=5) |
| imap | fetch-flags | cpu_ms |  | 254 (242–370, n=5) |
| imap | fetch-flags | block_ms |  | 2.58 (2.38–19.99, n=5) |
| imap | search-subject | wall_ms |  | 43.42 (41.70–1322, n=5) |
| imap | search-subject | cpu_ms |  | 28.98 (21.41–45.57, n=5) |
| imap | search-subject | block_ms |  | 13.43 (13.03–15.12, n=5) |
| imap | search-from | wall_ms |  | 23.68 (22.75–86.72, n=5) |
| imap | search-from | cpu_ms |  | 19.18 (18.64–24.67, n=5) |
| imap | search-from | block_ms |  | 12.85 (11.93–13.23, n=5) |
| imap | search-message-id | wall_ms |  | 9.34 (8.50–372, n=5) |
| imap | search-message-id | cpu_ms |  | 8.09 (7.28–11.89, n=5) |
| imap | search-message-id | block_ms |  | 7.96 (7.34–11.35, n=5) |
| imap | search-unseen | wall_ms |  | 55.44 (53.45–58.69, n=5) |
| imap | search-unseen | cpu_ms |  | 55.67 (53.97–67.34, n=5) |
| imap | search-unseen | block_ms |  | 4.20 (3.92–4.28, n=5) |
| imap | search-body-rare | wall_ms |  | 17.25 (16.77–62.69, n=5) |
| imap | search-body-rare | cpu_ms |  | 17.72 (16.68–27.21, n=5) |
| imap | search-body-rare | block_ms |  | 12.13 (11.69–13.56, n=5) |
| imap | search-text-rare | wall_ms |  | 17.02 (16.76–18.64, n=5) |
| imap | search-text-rare | cpu_ms |  | 16.57 (16.34–17.83, n=5) |
| imap | search-text-rare | block_ms |  | 11.83 (11.56–13.55, n=5) |
| imap | search-body-common | wall_ms |  | 199 (198–206, n=5) |
| imap | search-body-common | cpu_ms |  | 70.74 (58.85–88.44, n=5) |
| imap | search-body-common | block_ms |  | 35.20 (32.70–36.86, n=5) |
| imap | idle-session | rss_kb |  | 16.50 (16.50–16.50, n=1) |
| imap | idle-session | heap_kb |  | 20.53 (20.53–20.53, n=1) |
| imap | budgets | failed |  | 0.000 (0.000–0.000, n=1) |
| imaptest | stress-10-clients | commands |  | 804023 (804023–804023, n=1) |
| imaptest | stress-10-clients | commands_per_s |  | 2680 (2680–2680, n=1) |
| imaptest | stress-10-clients | errors |  | 0.000 (0.000–0.000, n=1) |
