# Bench suite

- machine: `{"platform":"darwin","release":"27.2.0","arch":"arm64","nproc":12,"cpu":"Apple M4 Pro","mem_gb":24,"node":"v24.22.1","loadavg":[5.5,5.9,5.44],"at":"2026-12-01T22:11:38.858Z","top":["75.7 node","11.1 OrbStack Helper","9.9 io.tailscale.ipn.macsys.network-extension","6.8 Code Helper (Renderer)","6.0 WindowServer","4.6 plugin-container","4.3 prime-agent","3.6 prime-agent"],"containers":["quirky_bouman","quirky_goldwasser","p-perf-ec2-stal","haraka-v4-s-auth-ldap-haraka-v4-47157-6ca722","c-clients-mailpit","supabase_db_DealSync","supabase_storage_DealSync","supabase_rest_DealSync","supabase_inbucket_DealSync","supabase_auth_DealSync","supabase_kong_DealSync","api-postgres-1","logto","postgres","thirsty_pare"]}`
- machine: `{"platform":"darwin","release":"27.2.0","arch":"arm64","nproc":12,"cpu":"Apple M4 Pro","mem_gb":24,"node":"v24.22.1","loadavg":[14.63,10.59,8.44],"at":"2026-12-01T22:44:16.809Z","top":["78.5 OrbStack Helper","29.0 WindowServer","12.0 fseventsd","6.5 OrbStack","5.8 com.apple.WebKit.WebContent","5.4 Terminal","5.2 Activity Monitor","4.1 Firefox GPU Helper"],"containers":["quirky_bouman","quirky_goldwasser","haraka-v4-s-auth-ldap-haraka-v4-47157-6ca722","c-clients-mailpit","supabase_db_DealSync","supabase_storage_DealSync","supabase_rest_DealSync","supabase_inbucket_DealSync","supabase_auth_DealSync","supabase_kong_DealSync","api-postgres-1","logto","postgres","thirsty_pare"]}`

| area | scenario | metric | v3 | v4 |
| --- | --- | --- | --- | --- |
| smtp | 2k-lockstep-c50 | msgs_per_s | 5982 (5853–6022, n=5) | 9264 (8791–9428, n=5) |
| smtp | 2k-lockstep-c50 | cpu_ms_per_msg | 0.181 (0.178–0.185, n=5) | 0.119 (0.118–0.127, n=5) |
| smtp | 2k-lockstep-c50 | p99_ms | 13.40 (13.31–14.14, n=5) | 10.20 (10.11–12.01, n=5) |
| smtp | 2k-lockstep-c50 | loadavg_1m | 5.50 (4.22–6.75, n=5) | 5.24 (3.97–6.40, n=5) |
| smtp | 2k-pipelined-c50 | msgs_per_s | 6428 (6302–6482, n=5) | 11655 (11510–11803, n=5) |
| smtp | 2k-pipelined-c50 | cpu_ms_per_msg | 0.170 (0.167–0.171, n=5) | 0.098 (0.097–0.098, n=5) |
| smtp | 2k-pipelined-c50 | p99_ms | 10.69 (10.46–10.89, n=5) | 8.20 (7.95–8.27, n=5) |
| smtp | 2k-pipelined-c50 | loadavg_1m | 4.80 (4.18–6.01, n=5) | 4.59 (4.49–5.40, n=5) |
| smtp | 2k-1msg-c50 | msgs_per_s | 3605 (3574–3666, n=5) | 4844 (4574–4967, n=5) |
| smtp | 2k-1msg-c50 | cpu_ms_per_msg | 0.298 (0.294–0.301, n=5) | 0.242 (0.236–0.246, n=5) |
| smtp | 2k-1msg-c50 | p99_ms | 6.14 (5.77–6.51, n=5) | 4.00 (3.82–6.30, n=5) |
| smtp | 2k-1msg-c50 | loadavg_1m | 5.10 (4.51–8.00, n=5) | 4.67 (3.87–4.71, n=5) |
| smtp | 100k-c50 | msgs_per_s | 1662 (1630–1675, n=5) | 5649 (5176–5670, n=5) |
| smtp | 100k-c50 | cpu_ms_per_msg | 0.747 (0.737–0.758, n=5) | 0.241 (0.240–0.257, n=5) |
| smtp | 100k-c50 | p99_ms | 48.17 (44.98–50.49, n=5) | 16.57 (16.42–23.54, n=5) |
| smtp | 100k-c50 | loadavg_1m | 5.38 (4.23–9.73, n=5) | 5.36 (4.54–9.35, n=5) |
| smtp | 5m-c10 | msgs_per_s | 45.38 (45.16–46.01, n=5) | 268 (262–270, n=5) |
| smtp | 5m-c10 | cpu_ms_per_msg | 26.22 (25.97–26.24, n=5) | 6.44 (6.39–6.52, n=5) |
| smtp | 5m-c10 | p99_ms | 319 (311–332, n=5) | 55.45 (54.63–56.79, n=5) |
| smtp | 5m-c10 | loadavg_1m | 5.38 (4.11–8.97, n=5) | 7.27 (3.95–10.04, n=5) |
| smtp | starttls-1msg-c50 | msgs_per_s | 1877 (1855–1903, n=5) | 2069 (2054–2124, n=5) |
| smtp | starttls-1msg-c50 | cpu_ms_per_msg | 0.675 (0.628–0.693, n=5) | 0.628 (0.612–0.641, n=5) |
| smtp | starttls-1msg-c50 | p99_ms | 8.29 (8.01–8.65, n=5) | 7.62 (6.76–8.35, n=5) |
| smtp | starttls-1msg-c50 | loadavg_1m | 7.01 (5.88–11.60, n=5) | 6.48 (6.14–8.26, n=5) |
| smtp | idle-5000 | rss_per_conn_kb | 18.23 (13.02–21.83, n=5) | 22.92 (21.10–23.26, n=5) |
| smtp | idle-5000 | loadavg_1m | 6.40 (5.43–20.76, n=5) | 9.16 (5.27–14.81, n=5) |
| smtp | 2k-c50-noop50 | msgs_per_s | 3133 (3028–3220, n=5) | 5440 (5356–5649, n=5) |
| smtp | 2k-c50-noop50 | cpu_ms_per_msg | 0.353 (0.345–0.364, n=5) | 0.199 (0.194–0.203, n=5) |
| smtp | 2k-c50-noop50 | p99_ms | 23.31 (22.07–25.00, n=5) | 17.48 (17.09–17.96, n=5) |
| smtp | 2k-c50-noop50 | loadavg_1m | 10.72 (4.84–28.22, n=5) | 7.72 (4.50–23.26, n=5) |
| smtp | 2k-c50-realistic | msgs_per_s | 1931 (1878–1954, n=5) | 2587 (2543–2601, n=5) |
| smtp | 2k-c50-realistic | cpu_ms_per_msg | 0.627 (0.619–0.636, n=5) | 0.533 (0.531–0.541, n=5) |
| smtp | 2k-c50-realistic | p99_ms | 43.08 (40.67–44.91, n=5) | 36.43 (36.27–38.51, n=5) |
| smtp | 2k-c50-realistic | loadavg_1m | 8.12 (4.23–24.72, n=5) | 7.20 (3.96–24.62, n=5) |
| outbound | fs-queue | msgs_per_s | 3209 (2817–3292, n=5) | 862 (785–928, n=5) |
| outbound | fs-queue | cpu_ms_per_msg | 0.530 (0.525–0.595, n=5) | 1.04 (0.787–1.28, n=5) |
| outbound | memory-queue | msgs_per_s |  | 5830 (5511–5864, n=5) |
| outbound | memory-queue | cpu_ms_per_msg |  | 0.218 (0.213–0.219, n=5) |
| mailbox | 1-account | delivered_msgs_per_s |  | 98.75 (93.56–110, n=5) |
| mailbox | 1-account | smtp_msgs_per_s |  | 336 (318–345, n=5) |
| mailbox | 1-account | cpu_ms_per_msg |  | 5.16 (4.35–6.66, n=5) |
| mailbox | 1-account | drain_ms |  | 24162 (21485–24757, n=5) |
| mailbox | 1-account | errors |  | 0.000 (0.000–0.000, n=5) |
| mailbox | 8-account | delivered_msgs_per_s |  | 97.12 (72.32–111, n=5) |
| mailbox | 8-account | smtp_msgs_per_s |  | 321 (249–335, n=5) |
| mailbox | 8-account | cpu_ms_per_msg |  | 5.92 (5.07–6.79, n=5) |
| mailbox | 8-account | drain_ms |  | 23687 (19014–24758, n=5) |
| mailbox | 8-account | errors |  | 0.000 (0.000–0.000, n=5) |
| imap | select | wall_ms |  | 12.36 (12.23–13.77, n=5) |
| imap | select | cpu_ms |  | 12.43 (12.11–13.83, n=5) |
| imap | select | block_ms |  | 6.61 (6.61–7.70, n=5) |
| imap | select-rev2 | wall_ms |  | 12.20 (12.06–12.97, n=5) |
| imap | select-rev2 | cpu_ms |  | 12.29 (11.92–12.84, n=5) |
| imap | select-rev2 | block_ms |  | 6.62 (6.40–6.98, n=5) |
| imap | examine | wall_ms |  | 13.64 (12.15–14.55, n=5) |
| imap | examine | cpu_ms |  | 13.46 (12.03–14.37, n=5) |
| imap | examine | block_ms |  | 7.62 (6.57–7.85, n=5) |
| imap | status | wall_ms |  | 7.72 (7.59–8.17, n=5) |
| imap | status | cpu_ms |  | 7.70 (7.49–8.20, n=5) |
| imap | status | block_ms |  | 6.51 (6.28–6.92, n=5) |
| imap | fetch-flags | wall_ms |  | 203 (199–463, n=5) |
| imap | fetch-flags | cpu_ms |  | 223 (211–293, n=5) |
| imap | fetch-flags | block_ms |  | 1.91 (0.835–5.74, n=5) |
| imap | search-subject | wall_ms |  | 44.65 (43.31–230, n=5) |
| imap | search-subject | cpu_ms |  | 26.59 (22.68–40.40, n=5) |
| imap | search-subject | block_ms |  | 14.98 (13.44–18.11, n=5) |
| imap | search-from | wall_ms |  | 24.10 (23.62–42.84, n=5) |
| imap | search-from | cpu_ms |  | 19.69 (19.34–25.38, n=5) |
| imap | search-from | block_ms |  | 13.46 (12.19–15.01, n=5) |
| imap | search-message-id | wall_ms |  | 10.13 (9.28–52.97, n=5) |
| imap | search-message-id | cpu_ms |  | 8.80 (8.24–9.25, n=5) |
| imap | search-message-id | block_ms |  | 7.42 (6.62–8.02, n=5) |
| imap | search-unseen | wall_ms |  | 51.05 (49.29–58.71, n=5) |
| imap | search-unseen | cpu_ms |  | 58.24 (50.67–64.27, n=5) |
| imap | search-unseen | block_ms |  | 3.97 (3.28–4.81, n=5) |
| imap | search-body-rare | wall_ms |  | 15.70 (15.59–21.54, n=5) |
| imap | search-body-rare | cpu_ms |  | 15.32 (15.21–18.41, n=5) |
| imap | search-body-rare | block_ms |  | 10.90 (10.80–11.85, n=5) |
| imap | search-text-rare | wall_ms |  | 16.10 (15.91–16.46, n=5) |
| imap | search-text-rare | cpu_ms |  | 15.63 (15.51–16.00, n=5) |
| imap | search-text-rare | block_ms |  | 11.30 (11.06–11.64, n=5) |
| imap | search-body-common | wall_ms |  | 186 (180–195, n=5) |
| imap | search-body-common | cpu_ms |  | 61.17 (54.29–80.35, n=5) |
| imap | search-body-common | block_ms |  | 34.51 (33.00–35.85, n=5) |
| imap | idle-session | rss_kb |  | 10.27 (10.27–10.27, n=1) |
| imap | idle-session | heap_kb |  | 24.82 (24.82–24.82, n=1) |
| imap | budgets | failed |  | 0.000 (0.000–0.000, n=1) |
| imaptest | stress-10-clients | commands |  | 1275938 (1275938–1275938, n=1) |
| imaptest | stress-10-clients | commands_per_s |  | 4253 (4253–4253, n=1) |
| imaptest | stress-10-clients | errors |  | 0.000 (0.000–0.000, n=1) |
