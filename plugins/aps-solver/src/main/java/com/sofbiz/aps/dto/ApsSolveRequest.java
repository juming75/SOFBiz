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
