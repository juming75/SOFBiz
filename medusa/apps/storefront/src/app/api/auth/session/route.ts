import { NextResponse } from "next/server"
import { ROLE_PERMISSION_MATRIX, landingPathForRole } from "@/lib/auth-roles"
import { getUnifiedSession } from "@/lib/unified-session"

/** 统一会话自检端点：未登录 401；已登录返回角色、权限矩阵与角色默认落点。 */
export async function GET() {
  const session = await getUnifiedSession()
  if (!session) {
    return NextResponse.json({ code: 40101, message: "未登录" }, { status: 401 })
  }
  return NextResponse.json({
    uid: session.uid,
    role: session.role,
    partyId: session.partyId ?? null,
    displayName: session.displayName ?? null,
    capabilities: ROLE_PERMISSION_MATRIX[session.role],
    landingPath: landingPathForRole(session.role),
    expiresAt: session.exp,
  })
}
