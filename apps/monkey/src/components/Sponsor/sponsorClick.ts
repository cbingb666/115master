import PKG from '@/../package.json'

const CLICKED_VERSION_KEY = '115master_sponsor_clicked_version'

export function hasClickedSponsorForCurrentVersion() {
  try {
    return localStorage.getItem(CLICKED_VERSION_KEY) === PKG.version
  }
  catch {
    return false
  }
}

export function recordSponsorClick() {
  try {
    localStorage.setItem(CLICKED_VERSION_KEY, PKG.version)
  }
  catch {
    // 存储不可用时仍允许打开赞助页并关闭弹窗。
  }
}
