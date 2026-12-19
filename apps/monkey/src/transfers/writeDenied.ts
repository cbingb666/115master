export function writeDenied(message: string) {
  return /无权写入|无写入权限|无权保存|没有写入权限|没有权限写入|(?:目录|文件夹).*(?:只读|权限不足|无权限|禁止写入|不存在|已删除|已移入回收站)|(?:无权|无权限|没有权限).*(?:目录|文件夹)|permission denied|read[ -]only/i.test(message)
}
