
import subprocess, threading, time, json, os
os.chdir('/Users/matt/Dev/haraka-v4-fix-wire')
OUT = '/tmp/fixwire-stress'
os.makedirs(OUT, exist_ok=True)
done = threading.Event()
ci = []
def ci_loop():
    n = 0
    while n < 3 or not done.is_set():
        n += 1
        t = time.time()
        with open(f'{OUT}/ci-{n}.log', 'w') as f:
            rc = subprocess.call(['npm', 'run', 'ci'], stdout=f, stderr=subprocess.STDOUT)
        ci.append({'run': n, 'rc': rc, 's': round(time.time() - t)})
        json.dump(ci, open(f'{OUT}/ci.json', 'w'))
        if rc != 0:
            done.wait()
            return
th = threading.Thread(target=ci_loop); th.start()
time.sleep(20)
res = {'pass': 0, 'fail': 0, 'hang': 0, 'max_s': 0, 'overlapping_ci': 0}
for i in range(1, 201):
    t = time.time()
    p = subprocess.Popen(['node', '--test', '--test-timeout=60000', 'packages/wire/test/driver.test.ts', 'packages/wire/test/proxy.test.ts'],
                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    try:
        out, _ = p.communicate(timeout=120)
        k = 'pass' if p.returncode == 0 else 'fail'
    except subprocess.TimeoutExpired:
        p.kill(); out, _ = p.communicate(); k = 'hang'
    if k != 'pass':
        open(f'{OUT}/wire-{i}-{k}.log', 'wb').write(out)
    res[k] += 1
    res['max_s'] = max(res['max_s'], round(time.time() - t, 1))
    res['overlapping_ci'] = len(ci)
    res['iter'] = i
    json.dump(res, open(f'{OUT}/wire.json', 'w'))
done.set(); th.join()
res['ci'] = ci
json.dump(res, open(f'{OUT}/final.json', 'w'))
