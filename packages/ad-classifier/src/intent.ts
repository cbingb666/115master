import { normalize } from './index.ts'

/** Independent character groups, including benign uses of contact and link vocabulary. */
const patterns = [
  /加群|入群|进群|進群|交流群|资源群|分享群|群号|群聊|群已满|群已滿|qq群|电报群|電報群|群二维码/,
  /关注|關注|订阅|訂閱|公众号|公眾號|公号|公眾平台/,
  /扫码|掃碼|扫一扫|掃一掃|二维码|二維碼|微信|加我|联系|telegram|vx|wechat/,
  /领取|領取|福利|红包|礼包|送你|免费|免費|限时|優惠|优惠|折扣|充值|注册|邀请码|返利|赚钱|推广|广告/,
  /更多|海量|全网|每日更新|持续更新|长期更新|最新资源|资源合集|资源分享|资源库/,
  /请访问|点击|點擊|双击|打开|加入|戳我|点我|立即|必看|必读|请看|扫描|添加/,
  /网址|網址|网站|官网|官網|最新地址|发布页|永久地址|备用地址|防失联|防走失|导航|入口|在线/,
  /交友|同城约|看片|成人视频|游戏大厅|博彩|直播平台|赚钱|兼职|网赚|引流/,
  /https?[:：]|www\.|[a-z0-9]{2,}\.(?:com|cn|net|org|cc|top|xyz|vip|app|tv|me|co|io|club|info|site|live|gg)(?![a-z])/,
  /vip|会员|會員|付费|购买|代购|开通|订购|服务号|店铺|淘宝|拼多多/,
  /教程|教学|课程|讲义|文档|课件|教材|试题|练习|案例|素材|制作|设计|入门|基础|实例|实战|源码|作业|演示|示例/,
  /封面|字幕|剧照|海报|说明|解压|指南|目录|清单|索引|参考|手册|帮助|readme|poster|cover|thumb|fanart|license/,
  /第[0-9一二三四五六七八九十]+[集期章课节季]|s\d+e\d+|^\d{1,3}[.、]|^\d+分钟/,
  /[!！★☆◆●👉→☞【】]/u,
  /\d{5,}/,
]

export function intent(name: string) {
  const stem = normalize(name).replace(/\.[a-z0-9]{1,8}$/, '').replace(/[\s_-]+/gu, '')
  const flags = patterns.map(p => Number(p.test(stem)))
  return [...flags, flags.slice(0, 10).reduce((a, b) => a + b, 0)]
}
