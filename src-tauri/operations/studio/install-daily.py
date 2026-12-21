"""Install the per-user macOS collector. Account opt-in lives in yybox."""
import os
import plistlib
import shutil
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parent
runner = Path.home() / 'Library/Application Support/yybox/daily-runner'
runner.mkdir(parents=True, exist_ok=True, mode=0o700)
label = 'local.yybox.daily'
domain = f'gui/{os.getuid()}'
plist = Path.home() / 'Library/LaunchAgents' / (label + '.plist')
plist.parent.mkdir(exist_ok=True)
node = shutil.which('node')
if not node:
    raise SystemExit('Node unavailable')
config = dict(Label=label, RunAtLoad=True,
              ProgramArguments=[node, str(runner / 'daily-worker.cjs')],
              WorkingDirectory=str(runner), ProcessType='Background',
              StartCalendarInterval=[dict(Hour=23, Minute=m) for m in (50,55,59)],
              EnvironmentVariables=dict(YYBOX_ROOT=os.environ.get('YYBOX_ROOT', str(Path.home() / 'tools'))))
if plist.exists():
    if plistlib.loads(plist.read_bytes()).get('ProgramArguments',[])[-1:] != config['ProgramArguments'][-1:]:
        raise SystemExit('Existing unrelated agent')
    subprocess.run(['launchctl','bootout',domain+'/'+label],check=False)
for name in ['daily-worker.cjs','platform.cjs','daily.cjs','core.cjs','schema.json','services.cjs','boundaries.cjs','backend.py']:
    shutil.copyfile(root / name,runner / name)
    (runner / name).chmod(0o600)
plist.write_bytes(plistlib.dumps(config))
plist.chmod(0o600)
subprocess.run(['launchctl','bootstrap',domain,str(plist)],check=True)
