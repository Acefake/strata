import sqlite3,json,sys
from pathlib import Path
p=Path(json.load(sys.stdin)).resolve()
if not p.is_file() or p.suffix not in ['.db','.sqlite','.sqlite3']: raise ValueError()
db=sqlite3.connect(p.as_uri()+'?mode=ro&immutable=1',uri=True)
db.execute('pragma trusted_schema=off')
db.execute('pragma query_only=on')
platforms={1:'xiaohongshu',2:'tencent',3:'douyin',4:'kuaishou'}
accounts=[dict(legacyId=i,platform=platforms[t],alias=name) for i,t,name in db.execute('select id,type,userName from user_info limit 5000') if t in platforms]
files=[dict(legacyId=i,title=name,path=path) for i,name,path in db.execute('select id,filename,file_path from file_records limit 5000')]
print(json.dumps(dict(accounts=accounts,files=files)))
