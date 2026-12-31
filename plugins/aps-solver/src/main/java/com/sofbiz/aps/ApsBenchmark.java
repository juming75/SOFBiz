package com.sofbiz.aps;

import com.sofbiz.aps.domain.ApsWorkstation;
import com.sofbiz.aps.dto.ApsSolveRequest;
import com.sofbiz.aps.dto.ApsSolveResponse;
import com.sofbiz.aps.service.ApsSolverService;

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

public class ApsBenchmark {
    public static void main(String[] args) {
        int workOrders = args.length > 0 ? Integer.parseInt(args[0]) : 100;
        int workstations = args.length > 1 ? Integer.parseInt(args[1]) : 50;
        int slots = args.length > 2 ? Integer.parseInt(args[2]) : 12;
        int opsPerOrder = args.length > 3 ? Integer.parseInt(args[3]) : 2;
        ApsSolverService service = new ApsSolverService();

        ApsSolveRequest request = service.buildBenchmarkRequest(workOrders, workstations, slots, opsPerOrder);
        long startedAt = System.currentTimeMillis();
        ApsSolveResponse response = service.solve(request);
        long wallMs = System.currentTimeMillis() - startedAt;
        System.out.println("status=" + response.getStatus());
        System.out.println("workOrders=" + workOrders + " workstations=" + workstations + " slots=" + slots + " opsPerOrder=" + opsPerOrder);
        System.out.println("operationCount=" + response.getOperationCount() + " assigned=" + response.getAssignedOperationCount());
        System.out.println("score=" + response.getScore() + " hardScore=" + response.getHardScore() + " softScore=" + response.getSoftScore());
        System.out.println("lateOperationCount=" + response.getLateOperationCount());
        System.out.println("solverElapsedMs=" + response.getElapsedMs() + " wallElapsedMs=" + wallMs);
        boolean mainOk = verify(request, response, false);

        ApsSolveRequest tightRequest = service.buildTightRequest();
        ApsSolveResponse tightResponse = service.solve(tightRequest);
        System.out.println("tight.score=" + tightResponse.getScore() + " hardScore=" + tightResponse.getHardScore()
                + " softScore=" + tightResponse.getSoftScore() + " late=" + tightResponse.getLateOperationCount());
        boolean tightOk = verify(tightRequest, tightResponse, true);

        if (!mainOk || !tightOk) {
            System.err.println("APS benchmark verification failed: main=" + mainOk + " tight=" + tightOk);
            System.exit(1);
        }
        System.out.println("verification=PASS");
    }

    private static boolean verify(ApsSolveRequest request, ApsSolveResponse response, boolean requireLate) {
        Map<String, ApsSolveRequest.OperationInput> inputById = new HashMap<>();
        for (ApsSolveRequest.OperationInput op : request.getOperations()) {
            inputById.put(op.getId(), op);
        }
        Map<String, ApsWorkstation> stationById = new HashMap<>();
        for (ApsWorkstation station : request.getWorkstations()) {
            stationById.put(station.getId(), station);
        }
        Map<String, Integer> slotById = new HashMap<>();
        for (ApsSolveResponse.OperationResult result : response.getOperations()) {
            slotById.put(result.getId(), result.getSlotIndex());
        }
        Map<String, int[]> load = new HashMap<>();
        Set<String> violations = new HashSet<>();
        for (ApsSolveResponse.OperationResult result : response.getOperations()) {
            ApsSolveRequest.OperationInput input = inputById.get(result.getId());
            if (input == null || result.getWorkstationId() == null || result.getSlotIndex() == null) {
                violations.add("missing-assignment:" + result.getId());
                continue;
            }
            if (!input.getEligibleWorkstationIds().contains(result.getWorkstationId())) {
                violations.add("eligibility:" + result.getId());
            }
            if (input.getPreviousOperationId() != null) {
                Integer prevSlot = slotById.get(input.getPreviousOperationId());
                if (prevSlot == null || result.getSlotIndex() <= prevSlot) {
                    violations.add("precedence:" + result.getId());
                }
            }
            String key = result.getWorkstationId() + "#" + result.getSlotIndex();
            int[] hours = load.computeIfAbsent(key, ignored -> new int[2]);
            hours[0] += result.getLaborHours();
            hours[1] += result.getMachineHours();
            ApsWorkstation station = stationById.get(result.getWorkstationId());
            if (station != null) {
                if (hours[0] > station.getLaborCapacityHours() || hours[1] > station.getMachineSlotCapacityHours()) {
                    violations.add("capacity:" + key);
                }
            }
        }
        if (response.getHardScore() < 0) {
            violations.add("negative-hard-score:" + response.getHardScore());
        }
        if (requireLate && response.getLateOperationCount() == 0) {
            violations.add("expected-late-operations");
        }
        if (!violations.isEmpty()) {
            System.err.println("violations=" + violations);
        }
        System.out.println("verify.operations=" + response.getOperations().size()
                + " violations=" + violations.size()
                + " late=" + response.getLateOperationCount());
        return violations.isEmpty();
    }
}
