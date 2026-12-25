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
import type {
  LiveMessageDto,
  LiveOrderAttributionRequest,
  LiveOrderAttributionResult,
  LiveProductDto,
  LiveReconcileResult,
  LiveRoomDto,
  LiveSessionDto,
} from "./live-types"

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

  // ── M14 直播频道（管理端代理 + 订单归因） ──

  recordLiveOrderAttribution(
    liveSessionId: string,
    payload: LiveOrderAttributionRequest
  ): Promise<LiveOrderAttributionResult> {
    return this.client.recordLiveOrderAttribution(liveSessionId, payload)
  }

  reconcileLiveCounts(liveSessionId: string): Promise<LiveReconcileResult> {
    return this.client.reconcileLiveCounts(liveSessionId)
  }

  listLiveRooms(params: { storeId?: string; statusId?: string } = {}): Promise<{ items: LiveRoomDto[]; count: number }> {
    return this.client.listLiveRooms(params)
  }

  listLiveSessions(liveRoomId: string): Promise<{ items: LiveSessionDto[]; count: number }> {
    return this.client.listLiveSessions(liveRoomId)
  }

  startLiveSession(liveSessionId: string): Promise<LiveSessionDto> {
    return this.client.startLiveSession(liveSessionId)
  }

  endLiveSession(liveSessionId: string): Promise<LiveSessionDto> {
    return this.client.endLiveSession(liveSessionId)
  }

  listLiveMessages(
    liveSessionId: string,
    params: { auditStatusId?: string; limit?: number } = {}
  ): Promise<{ items: LiveMessageDto[]; count: number }> {
    return this.client.listLiveMessages(liveSessionId, params)
  }

  listLiveProducts(liveSessionId: string): Promise<{ items: LiveProductDto[]; count: number }> {
    return this.client.listLiveProducts(liveSessionId)
  }

  async findStatusEvent(eventId: string) {
    const [event] = await this.listOfbizOrderStatusEvents({ id: eventId }, { take: 1 })
    return event ?? null
  }
}

export default OfbizAdapterModuleService
