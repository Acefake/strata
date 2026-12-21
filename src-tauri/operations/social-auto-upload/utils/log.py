"""Keep browser logs out of persisted files and the Studio response stream."""
from loguru import logger

logger.remove()


def create_logger(name):
    return logger.bind(business_name=name)


douyin_logger = create_logger('douyin')
tencent_logger = create_logger('tencent')
xhs_logger = create_logger('xhs')
tiktok_logger = create_logger('tiktok')
bilibili_logger = create_logger('bilibili')
kuaishou_logger = create_logger('kuaishou')
baijiahao_logger = create_logger('baijiahao')
xiaohongshu_logger = create_logger('xiaohongshu')
youtube_logger = create_logger('youtube')
alipay_logger = create_logger('alipay')
weibo_logger = create_logger('weibo')
hupu_logger = create_logger('hupu')
dayu_logger = create_logger('dayu')
facebook_logger = create_logger('facebook')
