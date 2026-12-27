import { ModuleProvider, Modules } from "@medusajs/framework/utils"
import SofbizAuthService from "./services/sofbiz"

export default ModuleProvider(Modules.AUTH, {
  services: [SofbizAuthService],
})
