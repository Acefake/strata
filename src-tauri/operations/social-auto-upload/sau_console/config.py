from conf import BASE_DIR, Path
COOKIES_DIR = BASE_DIR / "cookies"
SAU_OPEN_BIN = Path(__file__).resolve().parents[1] / "sau_open.py"
DEFAULT_TENCENT_COLLECTIONS = []

PLATFORM_LABELS = {
    "tencent": "微信视频号",
    "douyin": "抖音",
    "xiaohongshu": "小红书",
    "kuaishou": "快手",
    "bilibili": "哔哩哔哩",
    "wechat": "微信公众号",
    "zhihu": "知乎",
    "weibo": "微博",
    "youtube": "YouTube",
    "baijiahao": "百家号",
    "alipay": "支付宝生活号",
    "hupu": "虎扑",
}

QR_LOGIN_PLATFORMS = (
    "tencent",
    "douyin",
    "xiaohongshu",
    "kuaishou",
    "weibo",
    "baijiahao",
    "alipay",
    "bilibili",
    "hupu",
)

STUDIO_OPEN_PLATFORMS = (
    "tencent",
    "douyin",
    "xiaohongshu",
    "kuaishou",
    "bilibili",
    "wechat",
    "zhihu",
    "weibo",
    "youtube",
)
