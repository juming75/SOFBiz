import { MedusaService } from "@medusajs/framework/utils"
import OrderStoreSplit from "./models/order-store-split"
import SettlementStatement from "./models/settlement-statement"

class SettlementModuleService extends MedusaService({
  OrderStoreSplit,
  SettlementStatement,
}) {}

export default SettlementModuleService
