import { ModuleProvider, Modules } from "@medusajs/framework/utils"
import WechatAuthService from "./services/wechat"

export default ModuleProvider(Modules.AUTH, {
  services: [WechatAuthService],
})
