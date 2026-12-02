# Bench suite

- machine: `{"platform":"darwin","release":"27.2.0","arch":"arm64","nproc":12,"cpu":"Apple M4 Pro","mem_gb":24,"node":"v24.22.1","loadavg":[2.46,3.23,3.52],"at":"2026-12-01T23:46:23.928Z","top":["72.0 node","38.2 io.tailscale.ipn.macsys.network-extension","15.7 WindowServer","9.4 prime-agent","9.2 Terminal","9.1 prime-agent","5.9 prime-agent","4.9 fseventsd"],"containers":["quirky_bouman","quirky_goldwasser","haraka-v4-s-auth-ldap-haraka-v4-47157-6ca722","c-clients-mailpit","supabase_db_DealSync","supabase_storage_DealSync","supabase_rest_DealSync","supabase_inbucket_DealSync","supabase_auth_DealSync","supabase_kong_DealSync","api-postgres-1","logto","postgres","thirsty_pare"]}`
- machine: `{"platform":"darwin","release":"27.2.0","arch":"arm64","nproc":12,"cpu":"Apple M4 Pro","mem_gb":24,"node":"v24.22.1","loadavg":[5.41,4.94,4.16],"at":"2026-12-02T00:20:25.447Z","top":["61.9 OrbStack Helper","18.2 fseventsd","10.1 OrbStack","8.3 plugin-container","2.5 node","2.4 opendirectoryd","1.5 firefox","1.3 locationd"],"containers":["quirky_bouman","quirky_goldwasser","haraka-v4-s-auth-ldap-haraka-v4-47157-6ca722","c-clients-mailpit","supabase_db_DealSync","supabase_storage_DealSync","supabase_rest_DealSync","supabase_inbucket_DealSync","supabase_auth_DealSync","supabase_kong_DealSync","api-postgres-1","logto","postgres","thirsty_pare"]}`

| area | scenario | metric | v3 | v4 |
| --- | --- | --- | --- | --- |
| smtp | 2k-lockstep-c50 | msgs_per_s | 6094 (5871–6144, n=5) | 13070 (12717–13347, n=5) |
| smtp | 2k-lockstep-c50 | cpu_ms_per_msg | 0.177 (0.175–0.184, n=5) | 0.088 (0.086–0.090, n=5) |
| smtp | 2k-lockstep-c50 | p99_ms | 14.98 (14.55–15.36, n=5) | 7.35 (7.22–7.49, n=5) |
| smtp | 2k-lockstep-c50 | eld_p99_ms | 2.58 (2.53–2.91, n=5) | 2.38 (2.23–2.97, n=5) |
| smtp | 2k-lockstep-c50 | rss_max_mb | 298 (292–301, n=5) | 509 (492–510, n=5) |
| smtp | 2k-lockstep-c50 | loadavg_1m | 3.16 (2.46–4.58, n=5) | 3.11 (2.72–4.78, n=5) |
| smtp | 2k-pipelined-c50 | msgs_per_s | 6549 (6322–6610, n=5) | 16588 (15871–16883, n=5) |
| smtp | 2k-pipelined-c50 | cpu_ms_per_msg | 0.167 (0.163–0.173, n=5) | 0.071 (0.070–0.074, n=5) |
| smtp | 2k-pipelined-c50 | p99_ms | 10.90 (10.74–11.31, n=5) | 5.73 (5.62–6.05, n=5) |
| smtp | 2k-pipelined-c50 | eld_p99_ms | 4.51 (3.78–5.09, n=5) | 3.29 (2.81–3.62, n=5) |
| smtp | 2k-pipelined-c50 | rss_max_mb | 281 (270–308, n=5) | 531 (527–681, n=5) |
| smtp | 2k-pipelined-c50 | loadavg_1m | 3.29 (2.87–4.44, n=5) | 3.32 (3.03–4.23, n=5) |
| smtp | 2k-1msg-c50 | msgs_per_s | 3680 (3672–3747, n=5) | 6829 (6747–6970, n=5) |
| smtp | 2k-1msg-c50 | cpu_ms_per_msg | 0.293 (0.288–0.294, n=5) | 0.172 (0.170–0.179, n=5) |
| smtp | 2k-1msg-c50 | p99_ms | 6.27 (6.01–6.42, n=5) | 3.47 (3.42–3.52, n=5) |
| smtp | 2k-1msg-c50 | eld_p99_ms | 2.30 (2.07–2.35, n=5) | 2.58 (2.50–4.12, n=5) |
| smtp | 2k-1msg-c50 | rss_max_mb | 298 (293–300, n=5) | 1385 (1322–1420, n=5) |
| smtp | 2k-1msg-c50 | loadavg_1m | 3.29 (3.17–4.13, n=5) | 3.45 (3.11–4.27, n=5) |
| smtp | 100k-c50 | msgs_per_s | 1685 (1661–1711, n=5) | 6676 (6618–6733, n=5) |
| smtp | 100k-c50 | cpu_ms_per_msg | 0.734 (0.677–0.749, n=5) | 0.208 (0.206–0.211, n=5) |
| smtp | 100k-c50 | p99_ms | 50.53 (50.34–54.01, n=5) | 13.98 (13.79–14.11, n=5) |
| smtp | 100k-c50 | eld_p99_ms | 10.15 (9.25–12.68, n=5) | 4.51 (3.35–5.08, n=5) |
| smtp | 100k-c50 | rss_max_mb | 392 (370–398, n=5) | 447 (436–464, n=5) |
| smtp | 100k-c50 | loadavg_1m | 4.13 (2.85–4.19, n=5) | 4.12 (2.72–6.73, n=5) |
| smtp | 5m-c10 | msgs_per_s | 45.65 (45.39–46.27, n=5) | 279 (275–281, n=5) |
| smtp | 5m-c10 | cpu_ms_per_msg | 26.10 (25.68–26.21, n=5) | 6.16 (6.07–6.31, n=5) |
| smtp | 5m-c10 | p99_ms | 321 (302–329, n=5) | 53.74 (53.30–53.85, n=5) |
| smtp | 5m-c10 | eld_p99_ms | 54.13 (52.88–67.59, n=5) | 8.09 (7.01–8.56, n=5) |
| smtp | 5m-c10 | rss_max_mb | 537 (512–547, n=5) | 433 (403–497, n=5) |
| smtp | 5m-c10 | loadavg_1m | 3.85 (3.00–6.68, n=5) | 3.75 (2.70–6.07, n=5) |
| smtp | starttls-1msg-c50 | msgs_per_s | 1923 (1821–1959, n=5) | 2647 (2621–2671, n=5) |
| smtp | starttls-1msg-c50 | cpu_ms_per_msg | 0.668 (0.600–0.701, n=5) | 0.439 (0.432–0.442, n=5) |
| smtp | starttls-1msg-c50 | p99_ms | 7.66 (7.14–8.26, n=5) | 5.46 (5.32–5.83, n=5) |
| smtp | starttls-1msg-c50 | eld_p99_ms | 2.12 (2.08–2.72, n=5) | 2.82 (2.27–3.15, n=5) |
| smtp | starttls-1msg-c50 | rss_max_mb | 254 (239–293, n=5) | 834 (783–859, n=5) |
| smtp | starttls-1msg-c50 | loadavg_1m | 3.20 (2.89–5.33, n=5) | 3.58 (2.91–6.04, n=5) |
| smtp | idle-5000 | rss_per_conn_kb | 18.12 (17.71–19.65, n=5) | 21.81 (20.96–24.00, n=5) |
| smtp | idle-5000 | loadavg_1m | 3.61 (2.93–5.26, n=5) | 3.67 (3.09–5.08, n=5) |
| smtp | 2k-c50-noop50 | msgs_per_s | 3227 (3190–3243, n=5) | 7188 (7158–7249, n=5) |
| smtp | 2k-c50-noop50 | cpu_ms_per_msg | 0.344 (0.343–0.349, n=5) | 0.152 (0.151–0.154, n=5) |
| smtp | 2k-c50-noop50 | p99_ms | 23.35 (23.15–23.70, n=5) | 13.38 (13.26–13.52, n=5) |
| smtp | 2k-c50-noop50 | eld_p99_ms | 5.48 (5.09–5.63, n=5) | 2.26 (2.17–3.30, n=5) |
| smtp | 2k-c50-noop50 | rss_max_mb | 273 (263–280, n=5) | 523 (514–528, n=5) |
| smtp | 2k-c50-noop50 | loadavg_1m | 3.02 (2.46–4.83, n=5) | 3.21 (2.70–4.43, n=5) |
| smtp | 2k-c50-realistic | msgs_per_s | 1973 (1954–1988, n=5) | 3691 (3659–3753, n=5) |
| smtp | 2k-c50-realistic | cpu_ms_per_msg | 0.612 (0.598–0.625, n=5) | 0.418 (0.412–0.420, n=5) |
| smtp | 2k-c50-realistic | p99_ms | 43.86 (43.35–44.26, n=5) | 27.36 (25.95–27.77, n=5) |
| smtp | 2k-c50-realistic | eld_p99_ms | 9.76 (8.89–14.58, n=5) | 11.09 (9.32–12.07, n=5) |
| smtp | 2k-c50-realistic | rss_max_mb | 334 (326–363, n=5) | 482 (474–486, n=5) |
| smtp | 2k-c50-realistic | loadavg_1m | 3.21 (2.47–3.87, n=5) | 3.26 (2.62–3.82, n=5) |
| outbound | fs-queue | msgs_per_s | 3264 (3167–3378, n=5) | 808 (781–813, n=5) |
| outbound | fs-queue | cpu_ms_per_msg | 0.525 (0.520–0.555, n=5) | 1.23 (0.964–1.27, n=5) |
| outbound | fs-queue-nofsync | msgs_per_s |  | 7134 (6614–7147, n=5) |
| outbound | fs-queue-nofsync | cpu_ms_per_msg |  | 0.297 (0.285–0.303, n=5) |
| outbound | memory-queue | msgs_per_s |  | 5853 (5828–5856, n=5) |
| outbound | memory-queue | cpu_ms_per_msg |  | 0.211 (0.210–0.216, n=5) |
| mailbox | 1-account | delivered_msgs_per_s |  | 246 (234–249, n=5) |
| mailbox | 1-account | smtp_msgs_per_s |  | 321 (297–329, n=5) |
| mailbox | 1-account | cpu_ms_per_msg |  | 2.66 (2.59–2.71, n=5) |
| mailbox | 1-account | drain_ms |  | 2901 (2682–3480, n=5) |
| mailbox | 1-account | errors |  | 0.000 (0.000–0.000, n=5) |
| mailbox | 1-account-queue-nofsync | delivered_msgs_per_s |  | 1116 (785–1147, n=5) |
| mailbox | 1-account-queue-nofsync | smtp_msgs_per_s |  | 2852 (2046–2872, n=5) |
| mailbox | 1-account-queue-nofsync | cpu_ms_per_msg |  | 1.25 (1.25–1.27, n=5) |
| mailbox | 1-account-queue-nofsync | drain_ms |  | 15506 (14984–16314, n=5) |
| mailbox | 1-account-queue-nofsync | errors |  | 0.000 (0.000–0.000, n=5) |
| mailbox | 8-account | delivered_msgs_per_s |  | 226 (219–254, n=5) |
| mailbox | 8-account | smtp_msgs_per_s |  | 309 (295–323, n=5) |
| mailbox | 8-account | cpu_ms_per_msg |  | 3.33 (2.97–3.52, n=5) |
| mailbox | 8-account | drain_ms |  | 3022 (2569–3708, n=5) |
| mailbox | 8-account | errors |  | 0.000 (0.000–0.000, n=5) |
| mailbox | 8-account-queue-nofsync | delivered_msgs_per_s |  | 1091 (767–1127, n=5) |
| mailbox | 8-account-queue-nofsync | smtp_msgs_per_s |  | 2725 (2366–3163, n=5) |
| mailbox | 8-account-queue-nofsync | cpu_ms_per_msg |  | 1.41 (1.38–1.45, n=5) |
| mailbox | 8-account-queue-nofsync | drain_ms |  | 16447 (14466–23230, n=5) |
| mailbox | 8-account-queue-nofsync | errors |  | 0.000 (0.000–0.000, n=5) |
| imap | select | wall_ms |  | 11.92 (11.88–14.17, n=5) |
| imap | select | cpu_ms |  | 12.01 (11.87–14.30, n=5) |
| imap | select | block_ms |  | 6.40 (6.35–8.45, n=5) |
| imap | select-rev2 | wall_ms |  | 11.91 (11.76–12.19, n=5) |
| imap | select-rev2 | cpu_ms |  | 11.97 (11.64–12.19, n=5) |
| imap | select-rev2 | block_ms |  | 6.36 (6.27–6.47, n=5) |
| imap | examine | wall_ms |  | 12.09 (11.99–12.12, n=5) |
| imap | examine | cpu_ms |  | 11.99 (11.94–12.28, n=5) |
| imap | examine | block_ms |  | 6.57 (6.31–6.58, n=5) |
| imap | status | wall_ms |  | 7.49 (7.43–7.68, n=5) |
| imap | status | cpu_ms |  | 7.49 (7.38–7.76, n=5) |
| imap | status | block_ms |  | 6.38 (6.33–6.48, n=5) |
| imap | fetch-flags | wall_ms |  | 201 (199–456, n=5) |
| imap | fetch-flags | cpu_ms |  | 241 (213–286, n=5) |
| imap | fetch-flags | block_ms |  | 2.06 (1.61–6.34, n=5) |
| imap | search-subject | wall_ms |  | 40.84 (40.47–222, n=5) |
| imap | search-subject | cpu_ms |  | 21.78 (21.51–37.49, n=5) |
| imap | search-subject | block_ms |  | 12.92 (12.73–14.47, n=5) |
| imap | search-from | wall_ms |  | 22.49 (21.79–36.74, n=5) |
| imap | search-from | cpu_ms |  | 20.23 (17.83–30.89, n=5) |
| imap | search-from | block_ms |  | 11.88 (11.40–13.02, n=5) |
| imap | search-message-id | wall_ms |  | 7.98 (7.62–52.91, n=5) |
| imap | search-message-id | cpu_ms |  | 6.90 (6.68–8.19, n=5) |
| imap | search-message-id | block_ms |  | 6.70 (6.36–7.20, n=5) |
| imap | search-unseen | wall_ms |  | 50.43 (48.76–52.02, n=5) |
| imap | search-unseen | cpu_ms |  | 54.77 (49.41–64.88, n=5) |
| imap | search-unseen | block_ms |  | 3.92 (3.32–4.70, n=5) |
| imap | search-body-rare | wall_ms |  | 15.93 (15.11–24.01, n=5) |
| imap | search-body-rare | cpu_ms |  | 15.22 (14.91–27.95, n=5) |
| imap | search-body-rare | block_ms |  | 11.06 (10.37–11.70, n=5) |
| imap | search-text-rare | wall_ms |  | 15.27 (15.12–15.46, n=5) |
| imap | search-text-rare | cpu_ms |  | 14.95 (14.74–15.12, n=5) |
| imap | search-text-rare | block_ms |  | 10.60 (10.31–10.73, n=5) |
| imap | search-body-common | wall_ms |  | 179 (178–194, n=5) |
| imap | search-body-common | cpu_ms |  | 58.02 (53.68–86.98, n=5) |
| imap | search-body-common | block_ms |  | 31.91 (31.73–35.00, n=5) |
| imap | idle-session | rss_kb |  | 8.75 (8.75–8.75, n=1) |
| imap | idle-session | heap_kb |  | 21.94 (21.94–21.94, n=1) |
| imap | budgets | failed |  | 0.000 (0.000–0.000, n=1) |
| imaptest | stress-10-clients | commands |  | 1461752 (1461752–1461752, n=1) |
| imaptest | stress-10-clients | commands_per_s |  | 4873 (4873–4873, n=1) |
| imaptest | stress-10-clients | errors |  | 0.000 (0.000–0.000, n=1) |
