from pathlib import Path
import subprocess,time
s=Path('src/control-core.ts');t=Path('test/control.test.js')
src=s.read_text();tests=t.read_text()
def run(label):
 start=time.monotonic()
 p=subprocess.run(['node','--test','--test-reporter=tap'],capture_output=True,text=True)
 print(label,round(time.monotonic()-start,3),p.returncode,[x for x in p.stdout.splitlines() if x.startswith(('not ok','# pass','# fail')) or 'ERR_ASSERTION' in x][:6])
 Path('../'+label+'.tap').write_text(p.stdout)
run('base')
for i,(a,b) in enumerate([('weight(result.blink)','result.blink'),('value <= 1e-4','value < 1e-4'),('timestampMs > lastTimestampMs','timestampMs >= lastTimestampMs')]):
 assert src.count(a)==1
 s.write_text(src.replace(a,b));run('mut'+str(i))
s.write_text(src.replace('weight(result.blink)','result.blink'))
t.write_text(tests+"""
test('blink clamps both ends', () => {
  for (const [v, expected] of [[2,1],[-1,0],[.5,.5]]) {
    const frame = mock(0);
    frame.expressions.blink = v;
    assert.equal(outputExpressions(frame).blink, expected);
  }
});
""")
run('red');s.write_text(src);run('green')
