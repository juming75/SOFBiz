import { ModuleProvider, Modules } from "@medusajs/framework/utils"
import PhoneOtpAuthService from "./services/phone-otp"

export default ModuleProvider(Modules.AUTH, {
  services: [PhoneOtpAuthService],
})
