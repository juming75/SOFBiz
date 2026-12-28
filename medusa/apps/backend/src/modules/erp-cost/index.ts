import { Module } from "@medusajs/framework/utils"
import ErpCostModuleService from "./service"

export const ERP_COST_MODULE = "erp_cost"

export default Module(ERP_COST_MODULE, {
  service: ErpCostModuleService,
})
