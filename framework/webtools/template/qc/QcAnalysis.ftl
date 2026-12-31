<#--
Licensed to the Apache Software Foundation (ASF) under one
or more contributor license agreements.  See the NOTICE file
distributed with this work for additional information
regarding copyright ownership.  The ASF licenses this file
to you under the Apache License, Version 2.0 (the
"License"); you may not use this file except in compliance
with the License.  You may obtain a copy of the License at

http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing,
software distributed under the License is distributed on an
"AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
KIND, either express or implied.  See the License for the
specific language governing permissions and limitations
under the License.
-->
<div class="screenlet">
  <div class="screenlet-title-bar">
    <ul>
      <li class="h3">${uiLabelMap.WebtoolsQcAnalysis}</li>
    </ul>
    <br class="clear"/>
  </div>
  <div class="screenlet-body">

<#if qcMsg?has_content>
    <div class="qc-msg" style="color:#b00; padding:6px 0">${qcMsg}</div>
</#if>

    <form method="get" action="<@ofbizUrl>QcAnalysis</@ofbizUrl>">
      <table class="basic-table" cellspacing="0">
        <tr class="header-row">
          <td>chartType</td>
          <td>
            <select name="chartType">
              <option value="XBAR_R">XBAR_R</option>
              <option value="XBAR_S">XBAR_S</option>
              <option value="I_MR">I_MR</option>
              <option value="P">P</option>
              <option value="C">C</option>
              <option value="U">U</option>
            </select>
          </td>
          <td>inspectionType</td>
          <td>
            <select name="inspectionType">
              <option value="OQC">OQC</option>
              <option value="IPQC">IPQC</option>
              <option value="IQC">IQC</option>
              <option value="FCT">FCT</option>
            </select>
          </td>
        </tr>
        <tr>
          <td>facilityId</td><td><input type="text" name="facilityId" size="12"/></td>
          <td>itemName</td><td><input type="text" name="itemName" size="12"/></td>
        </tr>
        <tr>
          <td>dateFrom</td><td><input type="text" name="dateFrom" size="12"/></td>
          <td>dateTo</td><td><input type="text" name="dateTo" size="12"/></td>
        </tr>
        <tr>
          <td>subgroupSize</td><td><input type="text" name="subgroupSize" size="12"/></td>
          <td>usl / lsl</td><td><input type="text" name="usl" size="5"/> / <input type="text" name="lsl" size="5"/></td>
        </tr>
        <tr>
          <td>productId</td><td><input type="text" name="productId" size="12"/></td>
          <td>aql</td>
          <td><input type="text" name="aql" size="5"/> <input type="submit" value="${uiLabelMap.WebtoolsQcQuery}"/></td>
        </tr>
      </table>
    </form>

<#if qcChartPointsJs?has_content>
    <div class="screenlet-title-bar">
      <h4>${uiLabelMap.WebtoolsQcControlChart}: ${qcChartType}</h4>
    </div>
    <div id="qcChartDiv" style="width:720px; height:250px"></div>
<#if qcRangePointsJs?has_content>
    <div id="qcRangeDiv" style="width:720px; height:250px"></div>
</#if>
    <table class="basic-table" cellspacing="0">
      <#list qcChartRows as row>
      <tr><td>${row.label!}</td><td>${row.value!}</td></tr>
      </#list>
    </table>
    <script type="text/javascript">
    (function () {
      var W = 720, H = 250, L = 56, R = 16, T = 16, B = 28;
      function drawQcChart(divId, pts, center, ucl, lcl, violText) {
        var n = pts.length;
        if (n < 1) { return; }
        var minV = Math.min(lcl, center), maxV = Math.max(ucl, center);
        for (var i = 0; i < n; i++) {
          if (pts[i] < minV) { minV = pts[i]; }
          if (pts[i] > maxV) { maxV = pts[i]; }
        }
        var span = maxV - minV;
        if (span <= 0) { span = 1; }
        var pad = span * 0.08;
        minV = minV - pad;
        maxV = maxV + pad;
        span = maxV - minV;
        var plotW = W - L - R, plotH = H - T - B;
        function yOf(v) { return T + Math.round((maxV - v) * plotH / span); }
        function xOf(i) { if (n <= 1) { return L + Math.round(plotW / 2); } return L + Math.round(i * plotW / (n - 1)); }
        var yU = yOf(ucl), yL = yOf(lcl), yC = yOf(center);
        var svg = '<svg xmls="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">';
        svg += '<line x1="' + L + '" y1="' + yU + '" x2="' + (W - R) + '" y2="' + yU + '" stroke="#d33" stroke-dasharray="5 3" stroke-width="1"/>';
        svg += '<text x="' + (W - R - 100) + '" y="' + (yU - 3) + '" font-size="11" fill="#d33">UCL ' + ucl + '</text>';
        svg += '<line x1="' + L + '" y1="' + yC + '" x2="' + (W - R) + '" y2="' + yC + '" stroke="#090" stroke-dasharray="7 4" stroke-width="1"/>';
        svg += '<text x="' + (W - R - 100) + '" y="' + (yC - 3) + '" font-size="11" fill="#090">CL ' + center + '</text>';
        svg += '<line x1="' + L + '" y1="' + yL + '" x2="' + (W - R) + '" y2="' + yL + '" stroke="#d33" stroke-dasharray="5 3" stroke-width="1"/>';
        svg += '<text x="' + (W - R - 100) + '" y="' + (yL - 3) + '" font-size="11" fill="#d33">LCL ' + lcl + '</text>';
        svg += '<line x1="' + L + '" y1="' + T + '" x2="' + L + '" y2="' + (H - B) + '" stroke="#888" stroke-width="1"/>';
        var path = '';
        for (var i = 0; i < n; i++) {
          if (i > 0) { path += ' '; }
          path += xOf(i) + ',' + yOf(pts[i]);
        }
        svg += '<polyline fill="none" stroke="#06c" stroke-width="1.5" points="' + path + '"/>';
        for (var i = 0; i < n; i++) {
          var isV = ('|' + violText + '|').indexOf('|' + i + '|') >= 0;
          svg += '<circle cx="' + xOf(i) + '" cy="' + yOf(pts[i]) + '" r="' + (isV ? 4 : 3) + '" fill="' + (isV ? '#d00' : '#06c') + '"/>';
        }
        svg += '<text x="' + L + '" y="' + (H - 8) + '" font-size="10" fill="#555">1</text>';
        svg += '<text x="' + (W - R - 12) + '" y="' + (H - 8) + '" font-size="10" fill="#555">' + n + '</text>';
        svg += '</svg>';
        document.getElementById(divId).innerHTML = svg;
      }
      drawQcChart('qcChartDiv', [${qcChartPointsJs}], ${qcChartCenter}, ${qcChartUcl}, ${qcChartLcl}, '${qcViolIndexes}');
<#if qcRangePointsJs?has_content>
      drawQcChart('qcRangeDiv', [${qcRangePointsJs}], ${qcRangeCenter}, ${qcRangeUcl}, ${qcRangeLcl}, '${qcRangeViolIndexes}');
</#if>
    })();
    </script>
</#if>

<#if qcCapRows?has_content>
    <div class="screenlet-title-bar">
      <h4>${uiLabelMap.WebtoolsQcCapability}</h4>
    </div>
    <table class="basic-table" cellspacing="0">
      <tr class="header-row"><td>参数</td><td>值</td></tr>
      <#list qcCapRows as row>
      <tr><td>${row.label!}</td><td>${row.value!}</td></tr>
      </#list>
    </table>
</#if>

<#if qcStateRows?has_content>
    <div class="screenlet-title-bar">
      <h4>${uiLabelMap.WebtoolsQcLotJudgeState}</h4>
    </div>
    <table class="basic-table" cellspacing="0">
      <#list qcStateRows as row>
      <tr><td>${row.label!}</td><td>${row.value!}</td></tr>
      </#list>
    </table>
</#if>

<#if qcJudgeRows?has_content>
    <div class="screenlet-title-bar">
      <h4>${uiLabelMap.WebtoolsQcLotJudges}</h4>
    </div>
    <table class="basic-table" cellspacing="0">
      <tr class="header-row">
        <td>lotId</td><td>aql</td><td>lotSize</td><td>sampleQty</td><td>ac</td><td>re</td>
        <td>defectQty</td><td>verdict</td><td>severity</td><td>restartedFlag</td><td>reason</td>
      </tr>
      <#list qcJudgeRows as j>
      <tr>
        <td>${j.lotId!}</td><td>${j.aql!}</td><td>${j.lotSize!}</td><td>${j.sampleQty!}</td>
        <td>${j.ac!}</td><td>${j.re!}</td><td>${j.defQty!}</td><td>${j.verdict!}</td>
        <td>${j.severity!}</td><td>${j.restarted!}</td><td>${j.reason!}</td>
      </tr>
      </#list>
    </table>
</#if>

  </div>
</div>
