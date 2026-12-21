import sys,os,json,base64,threading,time
out=os.dup(1)
os.dup2(2,1)
os.environ["YYBOX_FAST_QR"] = "1"
from sau_console.qr_login import QRLoginManager
from sau_console.config import QR_LOGIN_PLATFORMS
platform,alias=sys.argv[1:]
if platform not in QR_LOGIN_PLATFORMS: raise ValueError()
manager=QRLoginManager()
sid=manager.start_session(platform,alias)['session_id']
# Windows select() accepts sockets only. Read the control pipe separately
# and keep all QRLoginManager calls on this thread.
cancel = threading.Event()
def watch_input():
    try:
        os.read(sys.stdin.fileno(), 1)
    finally:
        cancel.set()
threading.Thread(target=watch_input, daemon=True).start()
cancelled = False
previous = None
delay = 0.05
while True:
    if cancelled:
        time.sleep(delay)
    elif cancel.wait(delay):
        cancelled = True
        manager.cancel_session(sid)
    state = manager.get_session(sid)
    # A normal waiting message mentions future expiry. Only the manager
    # can terminate a session. Suppress stale images during a refresh.
    status = state['status']
    if status == 'waiting_scan' and state['message'].startswith('二维码已过期，正在自动刷新'):
        status = 'refreshing'
    key = (status, state['has_qr'], state.get('qr_version'))
    if key != previous:
        data = {'status': status}
        if status == 'waiting_scan' and state['has_qr']:
            image = manager.get_qr_image(sid)
            if image and image[1] in ('image/png', 'image/jpeg'):
                data['image'] = 'data:' + image[1] + ';base64,' + base64.b64encode(image[0]).decode()
        os.write(out, (json.dumps(data) + '\n').encode())
        if status != 'waiting_scan' or not state['has_qr'] or ('image' in data and key[2] is not None):
            previous = key
    if state['status'] not in ('starting', 'waiting_scan', 'scanned'):
        break
    delay = 0.05 if status == 'starting' else 0.35
