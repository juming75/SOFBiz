import { Module } from "@medusajs/framework/utils"
import OfbizAdapterModuleService from "./service"

export const OFBIZ_ADAPTER_MODULE = "ofbiz_adapter"

export default Module(OFBIZ_ADAPTER_MODULE, {
  service: OfbizAdapterModuleService,
})
