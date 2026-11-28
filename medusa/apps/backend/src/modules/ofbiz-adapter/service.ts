import { MedusaService } from "@medusajs/framework/utils"
import { OfbizClient } from "./client"
import OfbizOrderStatusEvent from "./models/ofbiz-order-status-event"
import type {
  ErpInventoryAvailability,
  ErpOrderCreateRequest,
  ErpOrderCreateResponse,
  ErpPriceQuote,
  ErpProduct,
} from "./types"

/**
 * OFBiz adapter: exposes the commerce contract to other Medusa modules.
 */
class OfbizAdapterModuleService extends MedusaService({
  OfbizOrderStatusEvent,
}) {
  private readonly client = new OfbizClient()

  getProduct(productId: string): Promise<ErpProduct> {
    return this.client.getProduct(productId)
  }

  getInventory(productId: string, facilityId?: string): Promise<ErpInventoryAvailability[]> {
    return this.client.getInventory(productId, facilityId)
  }

  getPrice(productId: string, params: { partyId?: string; quantity?: number } = {}): Promise<ErpPriceQuote> {
    return this.client.getPrice(productId, params)
  }

  createOrder(payload: ErpOrderCreateRequest): Promise<ErpOrderCreateResponse> {
    return this.client.createOrder(payload)
  }

  async findStatusEvent(eventId: string) {
    const [event] = await this.listOfbizOrderStatusEvents({ id: eventId }, { take: 1 })
    return event ?? null
  }
}

export default OfbizAdapterModuleService
