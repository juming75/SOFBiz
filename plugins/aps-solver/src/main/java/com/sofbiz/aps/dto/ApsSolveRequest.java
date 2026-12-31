package com.sofbiz.aps.dto;

import com.sofbiz.aps.domain.ApsWorkstation;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

public class ApsSolveRequest {
    private List<ApsWorkstation> workstations = new ArrayList<>();
    private List<OperationInput> operations = new ArrayList<>();
    private int slotCount = 12;
    private int timeLimitSeconds = 2;

    /**
     * 启发式模式：
     * - FORWARD：前向排程，工序尽量早开始（默认，适合交期优先）；
     * - BACKWARD：后向排程，工序尽量晚开始（适合 JIT/库存优先）；
     * - BALANCED：平衡模式，兼顾交期与工位均衡。
     */
    private String heuristicMode = "FORWARD";

    /**
     * 工序间最小间隔槽位数（连续时间约束）：0 表示无间隔要求。
     * 例如设为 1 表示前道工序结束后至少隔 1 个槽位才能开始后道工序。
     */
    private int minSlotGap = 0;

    public List<ApsWorkstation> getWorkstations() {
        return workstations;
    }

    public void setWorkstations(List<ApsWorkstation> workstations) {
        this.workstations = workstations;
    }

    public List<OperationInput> getOperations() {
        return operations;
    }

    public void setOperations(List<OperationInput> operations) {
        this.operations = operations;
    }

    public int getSlotCount() {
        return slotCount;
    }

    public void setSlotCount(int slotCount) {
        this.slotCount = slotCount;
    }

    public int getTimeLimitSeconds() {
        return timeLimitSeconds;
    }

    public void setTimeLimitSeconds(int timeLimitSeconds) {
        this.timeLimitSeconds = timeLimitSeconds;
    }

    public String getHeuristicMode() {
        return heuristicMode;
    }

    public void setHeuristicMode(String heuristicMode) {
        this.heuristicMode = heuristicMode;
    }

    public int getMinSlotGap() {
        return minSlotGap;
    }

    public void setMinSlotGap(int minSlotGap) {
        this.minSlotGap = minSlotGap;
    }

    public static class OperationInput {
        private String id;
        private String workOrderId;
        private int opSeq;
        private String previousOperationId;
        private Set<String> eligibleWorkstationIds = new LinkedHashSet<>();
        private int laborHours;
        private int machineHours;
        private int dueSlotIndex;

        public String getId() {
            return id;
        }

        public void setId(String id) {
            this.id = id;
        }

        public String getWorkOrderId() {
            return workOrderId;
        }

        public void setWorkOrderId(String workOrderId) {
            this.workOrderId = workOrderId;
        }

        public int getOpSeq() {
            return opSeq;
        }

        public void setOpSeq(int opSeq) {
            this.opSeq = opSeq;
        }

        public String getPreviousOperationId() {
            return previousOperationId;
        }

        public void setPreviousOperationId(String previousOperationId) {
            this.previousOperationId = previousOperationId;
        }

        public Set<String> getEligibleWorkstationIds() {
            return eligibleWorkstationIds;
        }

        public void setEligibleWorkstationIds(Set<String> eligibleWorkstationIds) {
            this.eligibleWorkstationIds = eligibleWorkstationIds;
        }

        public int getLaborHours() {
            return laborHours;
        }

        public void setLaborHours(int laborHours) {
            this.laborHours = laborHours;
        }

        public int getMachineHours() {
            return machineHours;
        }

        public void setMachineHours(int machineHours) {
            this.machineHours = machineHours;
        }

        public int getDueSlotIndex() {
            return dueSlotIndex;
        }

        public void setDueSlotIndex(int dueSlotIndex) {
            this.dueSlotIndex = dueSlotIndex;
        }
    }
}
