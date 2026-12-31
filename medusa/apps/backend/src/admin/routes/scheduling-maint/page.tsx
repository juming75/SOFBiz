"use client"

import { useCallback, useState } from "react"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { ArrowPath } from "@medusajs/icons"
import {
  Alert,
  Button,
  Container,
  Heading,
  Table,
  Text,
} from "@medusajs/ui"
import {
  saveSchedulingShift,
  saveSchedulingWorkstation,
} from "../../components/mes/shared"

/**
 * 排产主数据维护 Admin 页（工位/班次模板，幂等 upsert）：
 * - 工位：workstationCode 定位，resourceType MACHINE/MANUAL/HYBRID，人数标准/机时容量，状态 ACTIVE/DISABLED；
 * - 班次：shiftCode 定位，起止时间与净工时，状态 ACTIVE/DISABLED。
 * 数据走 /admin/mes/scheduling/{workstation,shift} 代理 → OFBiz carpaiScheduling*Save，错误码透传。
 */
const inputClass =
  "rounded-md border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-900 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none"

type WsForm = {
  workstationCode: string
  workstationName: string
  facilityId: string
  resourceType: string
  laborCountStd: string
  machineCapacityHours: string
  statusId: string
  remarks: string
}

type ShiftForm = {
  shiftCode: string
  shiftName: string
  startHhmm: string
  endHhmm: string
  hoursPerShift: string
  statusId: string
  remarks: string
}

const emptyWs: WsForm = {
  workstationCode: "",
  workstationName: "",
  facilityId: "CARPAI_FAC_STL_01",
  resourceType: "MANUAL",
  laborCountStd: "2",
  machineCapacityHours: "",
  statusId: "PS_WS_ACTIVE",
  remarks: "",
}

const emptyShift: ShiftForm = {
  shiftCode: "",
  shiftName: "",
  startHhmm: "08:00",
  endHhmm: "17:00",
  hoursPerShift: "8",
  statusId: "PS_SHIFT_ACTIVE",
  remarks: "",
}

const SchedulingMaintPage = () => {
  const [ws, setWs] = useState<WsForm>(emptyWs)
  const [wsMsg, setWsMsg] = useState<string | null>(null)
  const [wsSaving, setWsSaving] = useState(false)
  const [wsSaved, setWsSaved] = useState<Array<{ workstationCode: string; workstationName?: string; resourceType: string; statusId: string }>>([])

  const [shift, setShift] = useState<ShiftForm>(emptyShift)
  const [shiftMsg, setShiftMsg] = useState<string | null>(null)
  const [shiftSaving, setShiftSaving] = useState(false)
  const [shiftSaved, setShiftSaved] = useState<Array<{ shiftCode: string; shiftName?: string; startHhmm?: string; endHhmm?: string; hoursPerShift?: number; statusId: string }>>([])

  const submitWs = useCallback(async () => {
    if (!ws.workstationCode.trim()) {
      setWsMsg("workstationCode 必填")
      return
    }
    setWsSaving(true)
    setWsMsg(null)
    try {
      const res = await saveSchedulingWorkstation({
        workstationCode: ws.workstationCode.trim(),
        workstationName: ws.workstationName.trim() || undefined,
        facilityId: ws.facilityId.trim() || undefined,
        resourceType: ws.resourceType || undefined,
        laborCountStd: ws.laborCountStd ? Number(ws.laborCountStd) : undefined,
        machineCapacityHours: ws.machineCapacityHours ? Number(ws.machineCapacityHours) : undefined,
        statusId: ws.statusId || undefined,
        remarks: ws.remarks.trim() || undefined,
      })
      setWsMsg(res.updated ? "工位已更新（覆盖同 code）" : "工位已新建")
      setWsSaved((prev) => {
        const next = prev.filter((p) => p.workstationCode !== res.workstationCode)
        return [
          {
            workstationCode: res.workstationCode,
            workstationName: ws.workstationName,
            resourceType: res.resourceType,
            statusId: res.statusId,
          },
          ...next,
        ].slice(0, 20)
      })
      setWs({ ...emptyWs, facilityId: ws.facilityId })
    } catch (error) {
      setWsMsg(error instanceof Error ? error.message : String(error))
    } finally {
      setWsSaving(false)
    }
  }, [ws])

  const submitShift = useCallback(async () => {
    if (!shift.shiftCode.trim()) {
      setShiftMsg("shiftCode 必填")
      return
    }
    setShiftSaving(true)
    setShiftMsg(null)
    try {
      const res = await saveSchedulingShift({
        shiftCode: shift.shiftCode.trim(),
        shiftName: shift.shiftName.trim() || undefined,
        startHhmm: shift.startHhmm.trim() || undefined,
        endHhmm: shift.endHhmm.trim() || undefined,
        hoursPerShift: shift.hoursPerShift ? Number(shift.hoursPerShift) : undefined,
        statusId: shift.statusId || undefined,
        remarks: shift.remarks.trim() || undefined,
      })
      setShiftMsg(res.updated ? "班次已更新（覆盖同 code）" : "班次已新建")
      setShiftSaved((prev) => {
        const next = prev.filter((p) => p.shiftCode !== res.shiftCode)
        return [
          {
            shiftCode: res.shiftCode,
            shiftName: shift.shiftName,
            startHhmm: shift.startHhmm,
            endHhmm: shift.endHhmm,
            hoursPerShift: shift.hoursPerShift ? Number(shift.hoursPerShift) : undefined,
            statusId: res.statusId,
          },
          ...next,
        ].slice(0, 20)
      })
      setShift({ ...emptyShift })
    } catch (error) {
      setShiftMsg(error instanceof Error ? error.message : String(error))
    } finally {
      setShiftSaving(false)
    }
  }, [shift])

  return (
    <Container className="p-4">
      <div className="mb-4">
        <Heading level="h1">排产主数据维护</Heading>
      </div>
      <Text size="small" className="mb-4 text-gray-500">
        工位/班次按 code 幂等保存（同 code 覆盖更新）；状态 DISABLED 后不再进入负荷与排班窗口
      </Text>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-md border border-gray-200 bg-white p-4">
          <Heading level="h3" className="mb-3">
            工位
          </Heading>
          <div className="flex flex-col gap-2">
            <input className={inputClass} value={ws.workstationCode} onChange={(e) => setWs({ ...ws, workstationCode: e.target.value })} placeholder="workstationCode（唯一，必填）" />
            <input className={inputClass} value={ws.workstationName} onChange={(e) => setWs({ ...ws, workstationName: e.target.value })} placeholder="工位名称" />
            <input className={inputClass} value={ws.facilityId} onChange={(e) => setWs({ ...ws, facilityId: e.target.value })} placeholder="facilityId" />
            <div className="flex items-center gap-2">
              <select className={inputClass} value={ws.resourceType} onChange={(e) => setWs({ ...ws, resourceType: e.target.value })}>
                <option value="MANUAL">MANUAL（人工工位）</option>
                <option value="MACHINE">MACHINE（关键设备）</option>
                <option value="HYBRID">HYBRID（人机混合）</option>
              </select>
              <input className={`${inputClass} w-32`} value={ws.laborCountStd} onChange={(e) => setWs({ ...ws, laborCountStd: e.target.value })} placeholder="标准人数" />
              <input className={`${inputClass} w-32`} value={ws.machineCapacityHours} onChange={(e) => setWs({ ...ws, machineCapacityHours: e.target.value })} placeholder="机时/班" />
            </div>
            <div className="flex items-center gap-2">
              <select className={inputClass} value={ws.statusId} onChange={(e) => setWs({ ...ws, statusId: e.target.value })}>
                <option value="PS_WS_ACTIVE">启用</option>
                <option value="PS_WS_DISABLED">停用</option>
              </select>
              <input className={inputClass} value={ws.remarks} onChange={(e) => setWs({ ...ws, remarks: e.target.value })} placeholder="备注" />
              <Button size="small" variant="primary" disabled={wsSaving} onClick={() => void submitWs()}>
                保存
              </Button>
            </div>
            {wsMsg && (
              <Text size="small" className={wsMsg.includes("已") ? "text-emerald-600" : "text-rose-600"}>
                {wsMsg}
              </Text>
            )}
          </div>
          {wsSaved.length > 0 && (
            <div className="mt-4">
              <Heading level="h3" className="mb-2">本次会话已保存</Heading>
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>code</Table.HeaderCell>
                    <Table.HeaderCell>类型</Table.HeaderCell>
                    <Table.HeaderCell>状态</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {wsSaved.map((r) => (
                    <Table.Row key={r.workstationCode}>
                      <Table.Cell>{r.workstationCode}</Table.Cell>
                      <Table.Cell>{r.resourceType}</Table.Cell>
                      <Table.Cell>{r.statusId === "PS_WS_ACTIVE" ? "启用" : "停用"}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
          )}
        </div>

        <div className="rounded-md border border-gray-200 bg-white p-4">
          <Heading level="h3" className="mb-3">
            班次模板
          </Heading>
          <div className="flex flex-col gap-2">
            <input className={inputClass} value={shift.shiftCode} onChange={(e) => setShift({ ...shift, shiftCode: e.target.value })} placeholder="shiftCode（唯一，必填）" />
            <input className={inputClass} value={shift.shiftName} onChange={(e) => setShift({ ...shift, shiftName: e.target.value })} placeholder="班次名称" />
            <div className="flex items-center gap-2">
              <input className={`${inputClass} w-28`} value={shift.startHhmm} onChange={(e) => setShift({ ...shift, startHhmm: e.target.value })} placeholder="开始 HH:mm" />
              <input className={`${inputClass} w-28`} value={shift.endHhmm} onChange={(e) => setShift({ ...shift, endHhmm: e.target.value })} placeholder="结束 HH:mm" />
              <input className={`${inputClass} w-28`} value={shift.hoursPerShift} onChange={(e) => setShift({ ...shift, hoursPerShift: e.target.value })} placeholder="净工时(h)" />
            </div>
            <div className="flex items-center gap-2">
              <select className={inputClass} value={shift.statusId} onChange={(e) => setShift({ ...shift, statusId: e.target.value })}>
                <option value="PS_SHIFT_ACTIVE">启用</option>
                <option value="PS_SHIFT_DISABLED">停用</option>
              </select>
              <input className={inputClass} value={shift.remarks} onChange={(e) => setShift({ ...shift, remarks: e.target.value })} placeholder="备注" />
              <Button size="small" variant="primary" disabled={shiftSaving} onClick={() => void submitShift()}>
                保存
              </Button>
            </div>
            {shiftMsg && (
              <Text size="small" className={shiftMsg.includes("已") ? "text-emerald-600" : "text-rose-600"}>
                {shiftMsg}
              </Text>
            )}
          </div>
          {shiftSaved.length > 0 && (
            <div className="mt-4">
              <Heading level="h3" className="mb-2">本次会话已保存</Heading>
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>code</Table.HeaderCell>
                    <Table.HeaderCell>时段</Table.HeaderCell>
                    <Table.HeaderCell>净工时(h)</Table.HeaderCell>
                    <Table.HeaderCell>状态</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {shiftSaved.map((r) => (
                    <Table.Row key={r.shiftCode}>
                      <Table.Cell>{r.shiftCode}</Table.Cell>
                      <Table.Cell>{r.startHhmm ?? "—"} – {r.endHhmm ?? "—"}</Table.Cell>
                      <Table.Cell>{r.hoursPerShift ?? "—"}</Table.Cell>
                      <Table.Cell>{r.statusId === "PS_SHIFT_ACTIVE" ? "启用" : "停用"}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
          )}
        </div>
      </div>

      <div className="mt-4">
        <Alert>
          提示：维护页仅做主数据录入；负荷/排班/风险视图在「排产排班」页查看。停机中的工位/班次不进入容量计算。
        </Alert>
      </div>
    </Container>
  )
}

export const config = defineRouteConfig({
  label: "排产维护",
  icon: ArrowPath,
})

export default SchedulingMaintPage