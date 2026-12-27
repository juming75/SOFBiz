import { Module } from "@medusajs/framework/utils"
import ChannelHubModuleService from "./service"

/** 模块注册名只允许字母/数字/下划线（Medusa validateModuleName 约束） */
export const CHANNEL_HUB_MODULE = "channel_hub"

export default Module(CHANNEL_HUB_MODULE, {
  service: ChannelHubModuleService,
})
