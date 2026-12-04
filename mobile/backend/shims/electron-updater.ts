// electron-updater 대역 — 폰에서는 APK를 직접 설치하므로 자동 업데이트를 쓰지 않는다
import { EventEmitter } from 'events'

export const autoUpdater = Object.assign(new EventEmitter(), {
  autoDownload: false,
  autoInstallOnAppQuit: false,
  checkForUpdates: async (): Promise<null> => null,
  downloadUpdate: async (): Promise<string[]> => [],
  quitAndInstall: (): void => undefined
})
export default { autoUpdater }
