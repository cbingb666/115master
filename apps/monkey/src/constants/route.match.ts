import { Share } from '@115master/drive115'
import { MASTER_BASE_URL } from '.'

const ROUTE_MATCH = {
  HOME: [
    `https://${Share.CONSTANT.HOST_115.NORMAL}/?ct*`,
    `https://${Share.CONSTANT.HOST_115.NORMAL}/?aid*`,
  ],
  MASTER: `${MASTER_BASE_URL}*`,
  MAGNET: `${MASTER_BASE_URL}/magnet/*`,
  VIDEO: `${MASTER_BASE_URL}/video/*`,
  VIDEO_TOKEN: `*://${Share.CONSTANT.HOST_115.DL}/video/token`,
}

export default ROUTE_MATCH
