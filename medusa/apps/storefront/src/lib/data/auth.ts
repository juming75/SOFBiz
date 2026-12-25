import { sdk } from "../medusa"

export type AuthProviderInfo = {
  id: string
  display_name?: string
  flow?: string
}

/** 后端已启用的客户认证方式，用于登录页按配置展示入口。 */
export async function listAuthProviders(): Promise<AuthProviderInfo[]> {
  try {
    const { providers } = await sdk.auth.listProviders("customer")
    return (providers ?? []) as AuthProviderInfo[]
  } catch {
    return []
  }
}
