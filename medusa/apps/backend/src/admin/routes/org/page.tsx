/**
 * 组织/人员管理（Party 模型）- 管理台页（Medusa Admin 文件路由 /app/org）。
 * 左侧主体列表（关键词/类型筛选 + 分页），右侧详情面板（基本信息/角色/登录账号）。
 * 数据真实来自 /admin/org/* 代理路由，OFBiz /carpai/org/v1/* 为权威写入方。
 * 菜单通过 defineRouteConfig 自动注册到 Admin 侧边栏。
 */

import { useCallback, useEffect, useState } from "react"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { ArrowPath, MagnifyingGlass, Users, XMark } from "@medusajs/icons"
import {
  Alert,
  Button,
  Container,
  Heading,
  Input,
  Skeleton,
  Table,
  Text,
} from "@medusajs/ui"
import {
  LOGIN_ENABLED_LABEL,
  PARTY_STATUS_LABEL,
  PARTY_TYPE_LABEL,
  assignOrgRole,
  createOrgParty,
  createOrgUserLogin,
  formatDateTime,
  getOrgParty,
  inputClass,
  listOrgParties,
  listOrgRoles,
  revokeOrgRole,
  setOrgPartyStatus,
  setUserLoginEnabled,
  updateOrgParty,
  type OrgPartyDetail,
  type OrgPartyListData,
  type OrgRoleType,
} from "../../components/org/shared"

const PAGE_SIZE = 20

const OrgPage = () => {
  // ── 列表状态 ──
  const [keywordDraft, setKeywordDraft] = useState("")
  const [typeDraft, setTypeDraft] = useState("")
  const [appliedKeyword, setAppliedKeyword] = useState("")
  const [appliedType, setAppliedType] = useState("")
  const [offset, setOffset] = useState(0)
  const [reloadToken, setReloadToken] = useState(0)

  const [data, setData] = useState<OrgPartyListData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // ── 详情状态 ──
  const [detail, setDetail] = useState<OrgPartyDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [roles, setRoles] = useState<OrgRoleType[]>([])
  const [assignRoleTypeId, setAssignRoleTypeId] = useState("")
  const [loginIdDraft, setLoginIdDraft] = useState("")
  const [loginPwdDraft, setLoginPwdDraft] = useState("")
  const [editFirstName, setEditFirstName] = useState("")
  const [editLastName, setEditLastName] = useState("")
  const [editGroupName, setEditGroupName] = useState("")
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)

  // ── 新建主体表单 ──
  const [showCreate, setShowCreate] = useState(false)
  const [newType, setNewType] = useState("PERSON")
  const [newFirstName, setNewFirstName] = useState("")
  const [newLastName, setNewLastName] = useState("")
  const [newGroupName, setNewGroupName] = useState("")
  const [newRoleTypeId, setNewRoleTypeId] = useState("")
  const [newDescription, setNewDescription] = useState("")
  const [creating, setCreating] = useState(false)

  const loadList = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const result = await listOrgParties({
        keyword: appliedKeyword || undefined,
        partyTypeId: appliedType || undefined,
        limit: PAGE_SIZE,
        offset,
      })
      setData(result)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [appliedKeyword, appliedType, offset])

  const loadDetail = useCallback(async (partyId: string) => {
    setDetailLoading(true)
    setActionError(null)
    setActionNotice(null)
    try {
      const result = await getOrgParty(partyId)
      setDetail(result)
      setEditFirstName(result.firstName ?? "")
      setEditLastName(result.lastName ?? "")
      setEditGroupName(result.groupName ?? "")
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e))
      setDetail(null)
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadList()
  }, [loadList, reloadToken])

  useEffect(() => {
    listOrgRoles()
      .then((result) => setRoles(result.items ?? []))
      .catch(() => setRoles([]))
  }, [])

  const refreshAll = () => {
    setReloadToken((token) => token + 1)
    if (detail) {
      void loadDetail(detail.partyId)
    }
  }

  const runAction = async (label: string, fn: () => Promise<unknown>) => {
    setActionError(null)
    setActionNotice(null)
    try {
      await fn()
      setActionNotice(`${label}成功`)
      refreshAll()
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e))
    }
  }

  const handleCreateParty = async () => {
    setActionError(null)
    setCreating(true)
    try {
      const created = await createOrgParty({
        partyTypeId: newType,
        ...(newType === "PERSON" && newFirstName ? { firstName: newFirstName } : {}),
        ...(newType === "PERSON" && newLastName ? { lastName: newLastName } : {}),
        ...(newType === "PARTY_GROUP" && newGroupName ? { groupName: newGroupName } : {}),
        ...(newRoleTypeId ? { roleTypeId: newRoleTypeId } : {}),
        ...(newDescription ? { description: newDescription } : {}),
      })
      setActionNotice(`主体已创建：${created.partyId}`)
      setShowCreate(false)
      setNewFirstName("")
      setNewLastName("")
      setNewGroupName("")
      setNewRoleTypeId("")
      setNewDescription("")
      refreshAll()
      void loadDetail(created.partyId)
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e))
    } finally {
      setCreating(false)
    }
  }

  const search = () => {
    setAppliedKeyword(keywordDraft.trim())
    setAppliedType(typeDraft)
    setOffset(0)
  }

  const count = data?.count ?? 0

  return (
    <div className="space-y-4">
      <Container className="divide-y p-0">
        <div className="flex items-center justify-between px-6 py-4">
          <div className="flex flex-col gap-1">
            <Heading level="h2">组织与人员</Heading>
            <Text size="small" className="text-ui-fg-subtle">
              主体（个人/组织）、角色与登录账号维护，基于 OFBiz Party 模型（/org/v1/*）
            </Text>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              onClick={() => setReloadToken((token) => token + 1)}
              isLoading={loading}
            >
              <ArrowPath />
            </Button>
            <Button variant="primary" onClick={() => setShowCreate((prev) => !prev)}>
              新建主体
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 px-6 py-4">
          <input
            className={`${inputClass} max-w-64`}
            placeholder="搜索 ID / 姓名 / 组织名"
            value={keywordDraft}
            onChange={(e) => setKeywordDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") search()
            }}
          />
          <select
            className={`${inputClass} max-w-36`}
            value={typeDraft}
            onChange={(e) => setTypeDraft(e.target.value)}
          >
            <option value="">全部类型</option>
            <option value="PERSON">个人</option>
            <option value="PARTY_GROUP">组织</option>
          </select>
          <Button variant="secondary" onClick={search}>
            <MagnifyingGlass />
            查询
          </Button>
          {(appliedKeyword || appliedType) && (
            <Button
              variant="transparent"
              onClick={() => {
                setKeywordDraft("")
                setTypeDraft("")
                setAppliedKeyword("")
                setAppliedType("")
                setOffset(0)
              }}
            >
              <XMark />
              清除
            </Button>
          )}
        </div>

        {showCreate && (
          <div className="grid grid-cols-2 gap-3 px-6 py-4 md:grid-cols-3">
            <label className="flex flex-col gap-1 text-sm">
              主体类型
              <select
                className={inputClass}
                value={newType}
                onChange={(e) => setNewType(e.target.value)}
              >
                <option value="PERSON">个人（PERSON）</option>
                <option value="PARTY_GROUP">组织（PARTY_GROUP）</option>
              </select>
            </label>
            {newType === "PERSON" ? (
              <>
                <label className="flex flex-col gap-1 text-sm">
                  姓（lastName）
                  <input
                    className={inputClass}
                    value={newLastName}
                    onChange={(e) => setNewLastName(e.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  名（firstName）
                  <input
                    className={inputClass}
                    value={newFirstName}
                    onChange={(e) => setNewFirstName(e.target.value)}
                  />
                </label>
              </>
            ) : (
              <label className="flex flex-col gap-1 text-sm md:col-span-2">
                组织名称（groupName）
                <input
                  className={inputClass}
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                />
              </label>
            )}
            <label className="flex flex-col gap-1 text-sm">
              初始角色（可选）
              <select
                className={inputClass}
                value={newRoleTypeId}
                onChange={(e) => setNewRoleTypeId(e.target.value)}
              >
                <option value="">不分配</option>
                {roles.map((role) => (
                  <option key={role.roleTypeId} value={role.roleTypeId}>
                    {role.roleTypeId}
                    {role.description ? `（${role.description}）` : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm md:col-span-2">
              描述（可选）
              <input
                className={inputClass}
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
              />
            </label>
            <div className="flex items-end">
              <Button variant="primary" onClick={handleCreateParty} isLoading={creating}>
                创建主体
              </Button>
            </div>
          </div>
        )}

        {error && (
          <div className="px-6 py-4">
            <Alert variant="error" dismissible>{error}</Alert>
          </div>
        )}

        <div className="px-6 py-4">
          {loading && !data ? (
            <Skeleton className="h-64 w-full" />
          ) : (
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>显示名</Table.HeaderCell>
                  <Table.HeaderCell>主体 ID</Table.HeaderCell>
                  <Table.HeaderCell>类型</Table.HeaderCell>
                  <Table.HeaderCell>角色</Table.HeaderCell>
                  <Table.HeaderCell>状态</Table.HeaderCell>
                  <Table.HeaderCell>创建时间</Table.HeaderCell>
                  <Table.HeaderCell>操作</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {(data?.items ?? []).map((party) => (
                  <Table.Row key={party.partyId}>
                    <Table.Cell>{party.displayName}</Table.Cell>
                    <Table.Cell className="font-mono text-xs">{party.partyId}</Table.Cell>
                    <Table.Cell>{PARTY_TYPE_LABEL[party.partyTypeId] ?? party.partyTypeId}</Table.Cell>
                    <Table.Cell className="text-xs">
                      {party.roles.length > 0
                        ? party.roles.map((r) => r.roleTypeId).slice(0, 3).join(", ") +
                          (party.roles.length > 3 ? ` +${party.roles.length - 3}` : "")
                        : "-"}
                    </Table.Cell>
                    <Table.Cell>{PARTY_STATUS_LABEL[party.statusId ?? ""] ?? party.statusId}</Table.Cell>
                    <Table.Cell className="text-xs">{formatDateTime(party.createdDate)}</Table.Cell>
                    <Table.Cell>
                      <Button variant="secondary" size="small" onClick={() => void loadDetail(party.partyId)}>
                        详情
                      </Button>
                    </Table.Cell>
                  </Table.Row>
                ))}
                {(data?.items ?? []).length === 0 && (
                  <Table.Row>
                    <td colSpan={7} className="px-4 py-3 text-sm text-ui-fg-subtle">暂无主体记录</td>
                  </Table.Row>
                )}
              </Table.Body>
            </Table>
          )}
          <div className="mt-3 flex items-center justify-between">
            <Text size="small" className="text-ui-fg-subtle">
              共 {count} 条 · 第 {offset + 1}-{Math.min(offset + PAGE_SIZE, count)} 条
            </Text>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                size="small"
                disabled={offset <= 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              >
                上一页
              </Button>
              <Button
                variant="secondary"
                size="small"
                disabled={offset + PAGE_SIZE >= count}
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >
                下一页
              </Button>
            </div>
          </div>
        </div>
      </Container>

      {detail && (
        <Container className="divide-y p-0">
          <div className="flex items-center justify-between px-6 py-4">
            <div className="flex flex-col gap-1">
              <Heading level="h3">{detail.displayName}</Heading>
              <Text size="small" className="font-mono text-ui-fg-subtle">
                {detail.partyId} · {PARTY_TYPE_LABEL[detail.partyTypeId] ?? detail.partyTypeId} ·{" "}
                {PARTY_STATUS_LABEL[detail.statusId ?? ""] ?? detail.statusId}
              </Text>
            </div>
            <div className="flex gap-2">
              <Button
                variant={detail.statusId === "PARTY_ENABLED" ? "danger" : "secondary"}
                size="small"
                onClick={() =>
                  void runAction(
                    detail.statusId === "PARTY_ENABLED" ? "停用主体" : "启用主体",
                    () =>
                      setOrgPartyStatus(
                        detail.partyId,
                        detail.statusId === "PARTY_ENABLED" ? "PARTY_DISABLED" : "PARTY_ENABLED"
                      )
                  )
                }
              >
                {detail.statusId === "PARTY_ENABLED" ? "停用主体" : "启用主体"}
              </Button>
              <Button variant="transparent" size="small" onClick={() => setDetail(null)}>
                <XMark />
              </Button>
            </div>
          </div>

          {actionError && (
            <div className="px-6 py-3">
              <Alert variant="error" dismissible>{actionError}</Alert>
            </div>
          )}
          {actionNotice && (
            <div className="px-6 py-3">
              <Alert variant="success" dismissible>{actionNotice}</Alert>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 px-6 py-4 lg:grid-cols-2">
            <div className="space-y-3">
              <Text size="base" className="font-medium">基本信息</Text>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <span className="text-ui-fg-subtle">姓</span>
                <span>{detail.lastName || "-"}</span>
                <span className="text-ui-fg-subtle">名</span>
                <span>{detail.firstName || "-"}</span>
                <span className="text-ui-fg-subtle">组织名</span>
                <span>{detail.groupName || "-"}</span>
                <span className="text-ui-fg-subtle">描述</span>
                <span>{detail.description || "-"}</span>
                <span className="text-ui-fg-subtle">创建时间</span>
                <span>{formatDateTime(detail.createdDate)}</span>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                {detail.partyTypeId === "PERSON" ? (
                  <>
                    <label className="flex flex-col gap-1 text-xs">
                      姓
                      <input
                        className={`${inputClass} w-28`}
                        value={editLastName}
                        onChange={(e) => setEditLastName(e.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs">
                      名
                      <input
                        className={`${inputClass} w-28`}
                        value={editFirstName}
                        onChange={(e) => setEditFirstName(e.target.value)}
                      />
                    </label>
                  </>
                ) : (
                  <label className="flex flex-col gap-1 text-xs">
                    组织名
                    <input
                      className={`${inputClass} w-48`}
                      value={editGroupName}
                      onChange={(e) => setEditGroupName(e.target.value)}
                    />
                  </label>
                )}
                <Button
                  variant="secondary"
                  size="small"
                  onClick={() =>
                    void runAction("更新主体", () =>
                      updateOrgParty(detail.partyId, {
                        ...(detail.partyTypeId === "PERSON"
                          ? { firstName: editFirstName, lastName: editLastName }
                          : { groupName: editGroupName }),
                      })
                    )
                  }
                >
                  保存
                </Button>
              </div>
            </div>

            <div className="space-y-3">
              <Text size="base" className="font-medium">角色（{detail.roles.length}）</Text>
              <div className="space-y-1">
                {detail.roles.length === 0 && (
                  <Text size="small" className="text-ui-fg-subtle">未分配角色</Text>
                )}
                {detail.roles.map((role) => (
                  <div
                    key={role.roleTypeId}
                    className="flex items-center justify-between rounded-md border border-ui-border-base px-3 py-1.5 text-sm"
                  >
                    <span>
                      <span className="font-mono text-xs">{role.roleTypeId}</span>
                      {role.description ? (
                        <span className="ml-2 text-ui-fg-subtle">{role.description}</span>
                      ) : null}
                    </span>
                    <Button
                      variant="danger"
                      size="small"
                      onClick={() =>
                        void runAction(`撤销角色 ${role.roleTypeId}`, () =>
                          revokeOrgRole(detail.partyId, role.roleTypeId)
                        )
                      }
                    >
                      撤销
                    </Button>
                  </div>
                ))}
              </div>
              <div className="flex items-end gap-2">
                <select
                  className={`${inputClass} max-w-56`}
                  value={assignRoleTypeId || ""}
                  onChange={(e) => setAssignRoleTypeId(e.target.value)}
                >
                  <option value="">选择要分配的角色…</option>
                  {roles
                    .filter((role) => !detail.roles.some((r) => r.roleTypeId === role.roleTypeId))
                    .map((role) => (
                      <option key={role.roleTypeId} value={role.roleTypeId}>
                        {role.roleTypeId}
                        {role.description ? `（${role.description}）` : ""}
                      </option>
                    ))}
                </select>
                <Button
                  variant="secondary"
                  size="small"
                  disabled={!assignRoleTypeId}
                  onClick={() =>
                    void runAction(`分配角色 ${assignRoleTypeId}`, () =>
                      assignOrgRole(detail.partyId, assignRoleTypeId)
                    )
                  }
                >
                  分配角色
                </Button>
              </div>
            </div>
          </div>

          <div className="space-y-3 px-6 py-4">
            <Text size="base" className="font-medium">
              登录账号（{detail.userLogins.length}）
            </Text>
            <div className="space-y-1">
              {detail.userLogins.length === 0 && (
                <Text size="small" className="text-ui-fg-subtle">该主体暂无登录账号</Text>
              )}
              {detail.userLogins.map((login) => (
                <div
                  key={login.userLoginId}
                  className="flex items-center justify-between rounded-md border border-ui-border-base px-3 py-1.5 text-sm"
                >
                  <span>
                    <span className="font-mono text-xs">{login.userLoginId}</span>
                    <span
                      className={`ml-2 ${
                        login.enabled === "Y" ? "text-ui-fg-positive" : "text-ui-fg-error"
                      }`}
                    >
                      {LOGIN_ENABLED_LABEL[login.enabled ?? ""] ?? login.enabled}
                    </span>
                  </span>
                  <Button
                    variant={login.enabled === "Y" ? "danger" : "secondary"}
                    size="small"
                    onClick={() =>
                      void runAction(
                        login.enabled === "Y" ? `停用账号 ${login.userLoginId}` : `启用账号 ${login.userLoginId}`,
                        () => setUserLoginEnabled(login.userLoginId ?? "", login.enabled !== "Y")
                      )
                    }
                  >
                    {login.enabled === "Y" ? "停用" : "启用"}
                  </Button>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                登录账号名
                <input
                  className={`${inputClass} w-44`}
                  value={loginIdDraft}
                  onChange={(e) => setLoginIdDraft(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                初始密码（≥5 位）
                <input
                  className={`${inputClass} w-44`}
                  type="password"
                  value={loginPwdDraft}
                  onChange={(e) => setLoginPwdDraft(e.target.value)}
                />
              </label>
              <Button
                variant="primary"
                size="small"
                disabled={!loginIdDraft || loginPwdDraft.length < 5}
                onClick={() =>
                  void runAction(`创建账号 ${loginIdDraft}`, async () => {
                    await createOrgUserLogin(detail.partyId, {
                      userLoginId: loginIdDraft,
                      currentPassword: loginPwdDraft,
                    })
                    setLoginIdDraft("")
                    setLoginPwdDraft("")
                  })
                }
              >
                创建账号
              </Button>
            </div>
          </div>
        </Container>
      )}

      {detailLoading && <Skeleton className="h-32 w-full" />}
      {!loading && !data && <Input />}
    </div>
  )
}

export const config = defineRouteConfig({
  label: "组织与人员",
  icon: Users,
})

export default OrgPage
