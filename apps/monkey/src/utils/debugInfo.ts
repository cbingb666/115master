import { GM_info } from '$'
import PKG from '@/../package.json'
import { appLogger } from './logger'

/**
 * 调试信息
 */
class DebugInfo {
  logger = appLogger.sub('DebugInfo')

  constructor() {
  }

  bootstrapInfo() {
    const homepage = GM_info.script.homepage || PKG.homepage
    const supportURL = GM_info.script.supportURL || PKG.bugs.url
    this.logger.info(
      `
${GM_info.script.name} 启动成功，喜欢这个脚本的话，帮我在主页点个Star吧！
版本: ${GM_info.script.version}
作者: ${GM_info.script.author}
描述: ${GM_info.script.description}
主页: ${homepage}
Issues: ${supportURL}
常见问题: ${homepage}/discussions/categories/q-a
开始执行脚本时间：${performance.now()} ms`,
    )
  }
}

export const debugInfo = new DebugInfo()
