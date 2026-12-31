package com.sofbiz.aps.dto;

import java.util.ArrayList;
import java.util.List;

public class ApsSolveResponse {
    private String status;
    private String score;
    private long hardScore;
    private long softScore;
    private long elapsedMs;
    private int operationCount;
    private int workstationCount;
    private int slotCount;
    private int lateOperationCount;
    private int assignedOperationCount;
    private List<OperationResult> operations = new ArrayList<>();
    private List<WorkstationUtilization> utilization = new ArrayList<>();

    public String getStatus() {
        return status;
    }

    public void setStatus(String status) {
        this.status = status;
    }

    public String getScore() {
        return score;
    }

    public void setScore(String score) {
        this.score = score;
    }

    public long getHardScore() {
        return hardScore;
    }

    public void setHardScore(long hardScore) {
        this.hardScore = hardScore;
    }

    public long getSoftScore() {
        return softScore;
    }

    public void setSoftScore(long softScore) {
        this.softScore = softScore;
    }

    public long getElapsedMs() {
        return elapsedMs;
    }

    public void setElapsedMs(long elapsedMs) {
        this.elapsedMs = elapsedMs;
    }

    public int getOperationCount() {
        return operationCount;
    }

    public void setOperationCount(int operationCount) {
        this.operationCount = operationCount;
    }

    public int getWorkstationCount() {
        return workstationCount;
    }

    public void setWorkstationCount(int workstationCount) {
        this.workstationCount = workstationCount;
    }

    public int getSlotCount() {
        return slotCount;
    }

    public void setSlotCount(int slotCount) {
        this.slotCount = slotCount;
    }

    public int getLateOperationCount() {
        return lateOperationCount;
    }

    public void setLateOperationCount(int lateOperationCount) {
        this.lateOperationCount = lateOperationCount;
    }

    public int getAssignedOperationCount() {
        return assignedOperationCount;
    }

    public void setAssignedOperationCount(int assignedOperationCount) {
        this.assignedOperationCount = assignedOperationCount;
    }

    public List<OperationResult> getOperations() {
        return operations;
    }

    public void setOperations(List<OperationResult> operations) {
        this.operations = operations;
    }

    public List<WorkstationUtilization> getUtilization() {
        return utilization;
    }

    public void setUtilization(List<WorkstationUtilization> utilization) {
        this.utilization = utilization;
    }

    public static class OperationResult {
        private String id;
        private String workOrderId;
        private int opSeq;
        private String workstationId;
        private String workstationCode;
        private String resourceType;
        private Integer slotIndex;
        private int laborHours;
        private int machineHours;
        private int dueSlotIndex;
        private int lateSlots;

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

        public String getWorkstationId() {
            return workstationId;
        }

        public void setWorkstationId(String workstationId) {
            this.workstationId = workstationId;
        }

        public String getWorkstationCode() {
            return workstationCode;
        }

        public void setWorkstationCode(String workstationCode) {
            this.workstationCode = workstationCode;
        }

        public String getResourceType() {
            return resourceType;
        }

        public void setResourceType(String resourceType) {
            this.resourceType = resourceType;
        }

        public Integer getSlotIndex() {
            return slotIndex;
        }

        public void setSlotIndex(Integer slotIndex) {
            this.slotIndex = slotIndex;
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

        public int getLateSlots() {
            return lateSlots;
        }

        public void setLateSlots(int lateSlots) {
            this.lateSlots = lateSlots;
        }
    }

    public static class WorkstationUtilization {
        private String workstationId;
        private String workstationCode;
        private String resourceType;
        private int laborCapacityHours;
        private int machineCapacityHours;
        private int assignedLaborHours;
        private int assignedMachineHours;

        public String getWorkstationId() {
            return workstationId;
        }

        public void setWorkstationId(String workstationId) {
            this.workstationId = workstationId;
        }

        public String getWorkstationCode() {
            return workstationCode;
        }

        public void setWorkstationCode(String workstationCode) {
            this.workstationCode = workstationCode;
        }

        public String getResourceType() {
            return resourceType;
        }

        public void setResourceType(String resourceType) {
            this.resourceType = resourceType;
        }

        public int getLaborCapacityHours() {
            return laborCapacityHours;
        }

        public void setLaborCapacityHours(int laborCapacityHours) {
            this.laborCapacityHours = laborCapacityHours;
        }

        public int getMachineCapacityHours() {
            return machineCapacityHours;
        }

        public void setMachineCapacityHours(int machineCapacityHours) {
            this.machineCapacityHours = machineCapacityHours;
        }

        public int getAssignedLaborHours() {
            return assignedLaborHours;
        }

        public void setAssignedLaborHours(int assignedLaborHours) {
            this.assignedLaborHours = assignedLaborHours;
        }

        public int getAssignedMachineHours() {
            return assignedMachineHours;
        }

        public void setAssignedMachineHours(int assignedMachineHours) {
            this.assignedMachineHours = assignedMachineHours;
        }
    }
}
