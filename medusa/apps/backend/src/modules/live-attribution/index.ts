import { Module } from "@medusajs/framework/utils"
import LiveAttributionModuleService from "./service"

export const LIVE_ATTRIBUTION_MODULE = "live_attribution"

export default Module(LIVE_ATTRIBUTION_MODULE, {
  service: LiveAttributionModuleService,
})
