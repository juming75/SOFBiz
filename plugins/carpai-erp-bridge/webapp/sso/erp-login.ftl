<#--
Licensed to the Apache Software Foundation (ASF) under one
or more contributor license agreements.  See the NOTICE file
distributed with this work for additional information
regarding copyright ownership.  See the NOTICE file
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
<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>SOFBiz ERP 员工登录</title>
    <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
            font-family: -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
            background: linear-gradient(135deg, #1e3a5f 0%, #2c5282 100%);
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 20px;
        }
        .login-card {
            background: #fff;
            border-radius: 8px;
            box-shadow: 0 10px 40px rgba(0,0,0,0.2);
            width: 100%;
            max-width: 400px;
            padding: 40px 32px;
        }
        .brand {
            text-align: center;
            margin-bottom: 32px;
        }
        .brand-logo {
            font-size: 28px;
            font-weight: 700;
            color: #1e3a5f;
            letter-spacing: 1px;
        }
        .brand-sub {
            font-size: 13px;
            color: #718096;
            margin-top: 6px;
        }
        .form-group { margin-bottom: 20px; }
        .form-label {
            display: block;
            font-size: 13px;
            color: #2d3748;
            margin-bottom: 6px;
            font-weight: 500;
        }
        .form-input {
            width: 100%;
            padding: 10px 12px;
            border: 1px solid #cbd5e0;
            border-radius: 4px;
            font-size: 14px;
            transition: border-color 0.15s;
        }
        .form-input:focus {
            outline: none;
            border-color: #2c5282;
            box-shadow: 0 0 0 2px rgba(44,82,130,0.15);
        }
        .btn-submit {
            width: 100%;
            padding: 12px;
            background: #2c5282;
            color: #fff;
            border: none;
            border-radius: 4px;
            font-size: 15px;
            font-weight: 600;
            cursor: pointer;
            transition: background 0.15s;
            margin-top: 8px;
        }
        .btn-submit:hover { background: #1e3a5f; }
        .footer-note {
            margin-top: 24px;
            padding-top: 16px;
            border-top: 1px solid #e2e8f0;
            font-size: 12px;
            color: #a0aec0;
            text-align: center;
            line-height: 1.6;
        }
        .footer-note a { color: #2c5282; text-decoration: none; }
        .error-msg {
            background: #fff5f5;
            color: #c53030;
            border: 1px solid #feb2b2;
            padding: 10px 12px;
            border-radius: 4px;
            font-size: 13px;
            margin-bottom: 16px;
        }
    </style>
</head>
<body>
    <div class="login-card">
        <div class="brand">
            <div class="brand-logo">SOFBiz ERP</div>
            <div class="brand-sub">仓库 / 生产 / 财务 / 人力 · 员工入口</div>
        </div>

        <#if request.getAttribute('_ERROR_MESSAGE_')?has_content>
            <div class="error-msg">${request.getAttribute('_ERROR_MESSAGE_')}</div>
        </#if>

        <form method="POST" action="<#if request.contextPath??>${request.contextPath}</#if>/login">
            <input type="hidden" name="NONCE" value="<#if request.getAttribute('NONCE')??>${request.getAttribute('NONCE')}</#if>">
            <div class="form-group">
                <label class="form-label" for="USERNAME">账号</label>
                <input class="form-input" type="text" id="USERNAME" name="USERNAME"
                       autocomplete="username" required autofocus>
            </div>
            <div class="form-group">
                <label class="form-label" for="PASSWORD">密码</label>
                <input class="form-input" type="password" id="PASSWORD" name="PASSWORD"
                       autocomplete="current-password" required>
            </div>
            <button class="btn-submit" type="submit">登 录</button>
        </form>

        <div class="footer-note">
            登录后按岗位自动进入对应 ERP 模块工作台<br>
            买家 / 商户请走 <a href="http://localhost:8000/login">SOFBiz 商城统一入口</a>
        </div>
    </div>
</body>
</html>
