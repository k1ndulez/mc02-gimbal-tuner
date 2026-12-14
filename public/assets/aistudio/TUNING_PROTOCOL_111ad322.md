# MC02 云台串口调参协议（TUNING_PROTOCOL v1）

> 本文档是 **MaixCAM Pro 视觉端、STM32H723 固件、在线调参上位机（WebSerial）** 三方唯一的协议依据。
> 可直接整份喂给 Google AI Studio 生成匹配的 WebSerial 调参前端。
>
> 对应代码：
> - 固件：`mc02-gimbal/Core/Inc/protocol.h`（常量）、`comm.c`（传输）、`control.c`（参数/控制）、`telemetry.c`（遥测）
> - 视觉：`vision/track_target.py`
>
> 最后更新：2026-12-14

---

## 1. 物理链路

| 项 | 值 |
|---|---|
| 串口 | STM32 `USART1`：`PA9`(TX) / `PA10`(RX) ↔ MaixCAM Pro `/dev/ttyS0`；上位机经 USB 转串口接同一组引脚 |
| **波特率** | **460800**（三方必须一致：固件 `usart.c`、视觉 `track_target.py`、本文档） |
| 数据位 / 校验 / 停止位 | 8 / None / 1（8N1） |
| 流控 | 无 |
| 电平 | 3.3V TTL（共地必须可靠） |

> 注意：旧版 115200 的 ASCII 协议（`E,ex,ey\n`）**已废弃**，全部改为下述二进制帧。
> 固件上电后会主动发一帧 `TEXT` 启动横幅，上位机可据此确认链路。

带宽预算（460800 ≈ 46080 字节/秒）：

| 数据流 | 频率 | 帧长 | 占用 |
|---|---|---|---|
| 遥测 TELEMETRY（MCU→上位机） | 50 Hz | 63 B | 3150 B/s ≈ 7% |
| 视觉 VISION（MaixCAM→MCU） | ~30 Hz | 28 B | 840 B/s ≈ 2% |
| 调参 SET/ACK | 偶发 | ≤14 B | 可忽略 |

---

## 2. 帧结构（所有方向通用）

**全部多字节字段为 Little-Endian（小端）。**

| 字节偏移 | 字段 | 类型 | 说明 |
|---|---|---|---|
| 0 | SOF0 | u8 | 固定 `0xAA` |
| 1 | SOF1 | u8 | 固定 `0x55` |
| 2 | LEN | u8 | 载荷长度 0..255 |
| 3 | TYPE | u8 | 消息类型（见 §3） |
| 4 .. 4+LEN-1 | PAYLOAD | bytes | 载荷 |
| 4+LEN | CK_A | u8 | 校验和 A（累加和） |
| 5+LEN | CK_B | u8 | 校验和 B（异或和） |
| 6+LEN | EOF | u8 | 帧尾，固定 `0x5A` |

**整帧长度 = LEN + 7。**

### 2.1 校验和算法

对 **LEN、TYPE 和全部载荷字节**（即帧内偏移 `2 .. 3+LEN`，不含帧头/帧尾/校验本身）：

```
CK_A = (LEN + TYPE + PAYLOAD[0] + ... + PAYLOAD[LEN-1]) & 0xFF
CK_B = (LEN ^ TYPE ^ PAYLOAD[0] ^ ... ^ PAYLOAD[LEN-1])
```

两个校验相互独立，任一不符即整帧丢弃并重新搜索帧头。

#### C 参考实现（与固件 `protocol.h` 一致）

```c
void proto_checksum(uint8_t len, uint8_t type, const uint8_t *payload,
                    uint8_t *ck_a, uint8_t *ck_b)
{
    uint8_t a = (uint8_t)(len + type);
    uint8_t b = (uint8_t)(len ^ type);
    for (uint16_t i = 0; i < len; i++) {
        a = (uint8_t)(a + payload[i]);
        b = (uint8_t)(b ^ payload[i]);
    }
    *ck_a = a;
    *ck_b = b;
}
```

#### Python 参考实现

```python
def checksum(body: bytes) -> tuple[int, int]:
    """body = bytes([LEN, TYPE]) + payload"""
    return sum(body) & 0xFF, __import__("functools").reduce(lambda x, y: x ^ y, body, 0)

def build_frame(msg_type: int, payload: bytes) -> bytes:
    body = bytes((len(payload), msg_type)) + payload
    ca, cb = checksum(body)
    return b"\xAA\x55" + body + bytes((ca, cb, 0x5A))
```

#### JavaScript 参考实现（WebSerial 直接可用）

```javascript
function checksum(body) {          // body: Uint8Array = [LEN, TYPE, ...payload]
  let a = 0, b = 0;
  for (const x of body) { a = (a + x) & 0xFF; b ^= x; }
  return [a, b];
}

function buildFrame(type, payload) {   // payload: Uint8Array
  const body = new Uint8Array(2 + payload.length);
  body[0] = payload.length; body[1] = type;
  body.set(payload, 2);
  const [ca, cb] = checksum(body);
  const f = new Uint8Array(7 + payload.length);
  f[0] = 0xAA; f[1] = 0x55;
  f.set(body, 2);
  f[4 + payload.length] = ca;
  f[5 + payload.length] = cb;
  f[6 + payload.length] = 0x5A;
  return f;
}
```

---

## 3. 消息类型总表

| TYPE | 名称 | 方向 | 载荷长度 | 说明 |
|---|---|---|---|---|
| `0x01` | VISION | MaixCAM → MCU | 21 | 目标误差 + 速度（卡尔曼滤波后） |
| `0x02` | SET_PARAM | 上位机 → MCU | 6 | 写参数，MCU 回 ACK（带生效值回读） |
| `0x03` | GET_PARAM | 上位机 → MCU | 2 | 读单个参数，MCU 回 ACK |
| `0x04` | GET_PARAMS | 上位机 → MCU | 0 | 读全部参数，MCU 回 PARAMS |
| `0x05` | PARAMS | MCU → 上位机 | 2+6N | 全部参数快照（N=36） |
| `0x06` | ACK | MCU → 上位机 | 7 | 写/读/命令确认 |
| `0x07` | TELEMETRY | MCU → 上位机 | 56 | 50Hz 实时遥测（波形数据源） |
| `0x08` | CMD | 上位机 → MCU | 5 | 动作命令，MCU 回 ACK |
| `0x09` | TEXT | MCU → 上位机 | 0..255 | ASCII 调试文本（无结尾符） |

---

## 4. 各消息载荷定义

### 4.1 VISION（0x01，21 字节）

| 偏移 | 字段 | 类型 | 说明 |
|---|---|---|---|
| 0 | ts_ms | u32 | 视觉端时间戳（ms，无符号回绕） |
| 4 | ex | f32 | 归一化水平误差，右为正，-1..+1 |
| 8 | ey | f32 | 归一化垂直误差，下为正，-1..+1 |
| 12 | vx | f32 | 归一化水平速度（1/s），卡尔曼估计 |
| 16 | vy | f32 | 归一化垂直速度（1/s） |
| 20 | flags | u8 | bit0=目标有效；bit1=丢目标滑行(coasting) |

丢目标策略：视觉端短暂丢帧（≤0.35s）继续发 coasting 帧（预测外推 + 速度指数衰减）；
超时停发。MCU 侧另有 `COAST_MS`/`TIMEOUT_MS` 两级保护（§6）。

### 4.2 SET_PARAM（0x02，6 字节）

| 偏移 | 字段 | 类型 | 说明 |
|---|---|---|---|
| 0 | id | u16 | 参数 ID（§5） |
| 2 | value | f32 | 新值（整数型参数会四舍五入） |

MCU 回 ACK：`ref_id=id`，`status=0` 时 `value=实际生效值`（回读确认）；
超范围拒绝写入，`status=2`，`value=当前值`。

### 4.3 GET_PARAM（0x03，2 字节）

| 偏移 | 字段 | 类型 |
|---|---|---|
| 0 | id | u16 |

MCU 回 ACK：`ref_id=id, status=0, value=当前值`。

### 4.4 GET_PARAMS（0x04，0 字节）

空载荷。MCU 回一帧 PARAMS。**上位机连接后第一件事就发它**，自动同步全部参数。

### 4.5 PARAMS（0x05，2+6N 字节，当前 N=36，共 218 字节）

| 偏移 | 字段 | 类型 | 说明 |
|---|---|---|---|
| 0 | count | u16 | 参数个数 N |
| 2+6i | id[i] | u16 | 第 i 个参数 ID |
| 4+6i | value[i] | f32 | 第 i 个参数当前值 |

### 4.6 ACK（0x06，7 字节）

| 偏移 | 字段 | 类型 | 说明 |
|---|---|---|---|
| 0 | ref_id | u16 | SET/GET_PARAM：参数 ID；CMD：`0xF000 \| 命令码` |
| 2 | status | u8 | 见下表 |
| 3 | value | f32 | 生效值/当前值；命令类通常为 0（PING 为运行时间 ms） |

| status | 含义 |
|---|---|
| 0 | OK |
| 1 | 未知参数 ID / 命令 |
| 2 | 超出范围（拒绝写入，value=当前值） |
| 3 | 载荷长度错误 |

### 4.7 CMD（0x08，5 字节）

| 偏移 | 字段 | 类型 | 说明 |
|---|---|---|---|
| 0 | cmd | u8 | 命令码 |
| 1 | arg | f32 | 参数 |

| cmd | 名称 | arg | 行为 | ACK ref_id |
|---|---|---|---|---|
| 1 | PING | 忽略 | 链路测试 | `0xF001`，value=MCU 运行时间 ms |
| 2 | ZERO | 0=全部 1=Yaw 2=Pitch | 电机位置清零并重记零点（云台先停稳） | `0xF002` |
| 3 | CLEAR_PROTECT | 0=全部 1/2/3=电机地址 | 解除堵转/过热/过流保护 | `0xF003` |
| 4 | DEFAULTS | 忽略 | 全部参数恢复默认值 | `0xF004` |

> ZERO 会阻塞主循环约 0.1s 并暂停控制下发，完成后目标角从 0 重新开始。
> **参数不存 Flash：掉电/复位后恢复默认值**（避免 Flash 磨损与零点错乱风险）。

### 4.8 TELEMETRY（0x07，56 字节，默认 50Hz，周期可在线调）

| 偏移 | 字段 | 类型 | 说明 |
|---|---|---|---|
| 0 | t_ms | u32 | MCU 时间戳（ms） |
| 4 | mode | u8 | 0=IDLE 1=TRACK 2=MANUAL 3=STEP_TEST |
| 5 | enable | u8 | 0/1 |
| 6 | flags | u8 | bit0=视觉链路正常；bit1=滑行中 |
| 7 | fps | u8 | 视觉帧率（帧/秒，MCU 统计） |
| 8 | ex | f32 | 滤波后归一化误差 X |
| 12 | ey | f32 | 滤波后归一化误差 Y |
| 16 | vx | f32 | 归一化速度 X（滑行时已衰减） |
| 20 | vy | f32 | 归一化速度 Y |
| 24 | yaw_deg | f32 | Yaw 反馈角（度，CAN 回读） |
| 28 | pitch_deg | f32 | Pitch 反馈角（度，差动合成） |
| 32 | err_yaw | f32 | 控制误差 Yaw（等效度 = 归一化误差×半视场角） |
| 36 | err_pitch | f32 | 控制误差 Pitch（等效度） |
| 40 | out_yaw | f32 | PID+前馈输出 Yaw（度） |
| 44 | out_pitch | f32 | PID+前馈输出 Pitch（度） |
| 48 | tgt_yaw | f32 | 限速/限幅后实际目标 Yaw（度） |
| 52 | tgt_pitch | f32 | 实际目标 Pitch（度） |

推荐波形组合：`yaw_deg vs tgt_yaw`（跟踪滞后）、`err_yaw`（收敛过程）、
`out_yaw`（PID 输出/饱和观察）、`ex vs vx`（视觉质量）。

### 4.9 TEXT（0x09）

载荷为 ASCII 字节（无 `\0`/`\n` 结尾）。上电横幅示例：
`MC02 gimbal ready: proto=1 baud=460800 ctrl=200Hz telem=50Hz`

---

## 5. 参数总表（36 个，ID 为 u16）

所有参数均可通过 SET_PARAM 在线修改并带 ACK 回读；掉电恢复默认。
`int` 列标 ✓ 的参数只接受整数值（固件自动四舍五入）。

### 5.1 Yaw 轴 PID

| ID | 名称 | 默认 | 范围 | 单位 | 说明 |
|---|---|---|---|---|---|
| `0x0001` | kp_yaw | 100.0 | 0..1000 | 度/归一化误差 | 比例增益 |
| `0x0002` | ki_yaw | 300.0 | 0..2000 | 度/(误差·秒) | 积分增益（消稳态误差） |
| `0x0003` | kd_yaw | 0.0 | 0..100 | 度·秒/误差 | 微分增益（默认关） |
| `0x0004` | dir_yaw | -1.0 | -1..1 | — | 方向（安装决定，0=冻结） |
| `0x0005` | lim_yaw | 360.0 | 0..360 | 度 | 输出限幅（=轴软限位） |
| `0x0006` | acc_lim_yaw | 360.0 | 0..360 | 度 | 积分限幅（anti-windup） |

### 5.2 Pitch 轴 PID

| ID | 名称 | 默认 | 范围 | 单位 | 说明 |
|---|---|---|---|---|---|
| `0x0011` | kp_pitch | 35.0 | 0..1000 | 度/归一化误差 | |
| `0x0012` | ki_pitch | 40.0 | 0..2000 | 度/(误差·秒) | |
| `0x0013` | kd_pitch | 0.0 | 0..100 | 度·秒/误差 | |
| `0x0014` | dir_pitch | 1.0 | -1..1 | — | |
| `0x0015` | lim_pitch | 90.0 | 0..180 | 度 | 输出限幅 |
| `0x0016` | acc_lim_pitch | 90.0 | 0..180 | 度 | 积分限幅 |

### 5.3 前馈 / 死区 / 偏置 / 滤波 / 视场

| ID | 名称 | 默认 | 范围 | 单位 | 说明 |
|---|---|---|---|---|---|
| `0x0021` | ff_yaw | 8.0 | 0..50 | 度/(归一化速度) | 速度前馈系数（减小跟踪滞后） |
| `0x0022` | ff_pitch | 5.0 | 0..50 | 度/(归一化速度) | |
| `0x0031` | e_dead | 0.01 | 0..0.5 | 归一化 | 误差死区（减法死区，边界连续） |
| `0x0032` | v_dead | 0.08 | 0..2 | 1/s | 速度死区（低于它前馈不参与） |
| `0x0033` | offset_x | 0.0 | -1..1 | 归一化 | 目标偏置 X（想把目标压在画面偏左/右时用） |
| `0x0034` | offset_y | 0.0 | -1..1 | 归一化 | 目标偏置 Y |
| `0x0035` | e_alpha | 1.0 | 0.05..1 | — | MCU 侧误差一阶低通系数（1=不滤波，视觉端已有卡尔曼） |
| `0x0036` | d_alpha | 0.3 | 0.01..1 | — | 微分一阶低通系数（1=不滤波） |
| `0x0037` | fov_x | 30.0 | 5..90 | 度 | 水平半视场角（误差→等效度换算，遥测用） |
| `0x0038` | fov_y | 23.0 | 5..90 | 度 | 垂直半视场角 |

### 5.4 使能 / 模式 / 测试

| ID | 名称 | 默认 | 范围 | int | 说明 |
|---|---|---|---|---|---|
| `0x0041` | enable | 1 | 0..1 | ✓ | 总开关（0=停止下发，电机保持） |
| `0x0042` | mode | 1 | 0..3 | ✓ | 0=IDLE 1=TRACK 2=MANUAL 3=STEP_TEST |
| `0x0043` | manual_yaw | 0.0 | -360..360 | | MANUAL 模式 Yaw 目标角（度） |
| `0x0044` | manual_pitch | 0.0 | -180..180 | | MANUAL 模式 Pitch 目标角（度） |
| `0x0045` | step_amp | 30.0 | 0..180 | | STEP_TEST 方波幅值（度，作用于 Yaw） |
| `0x0046` | step_period | 2000 | 100..20000 | ✓ | STEP_TEST 方波周期（ms） |

模式说明：
- **IDLE(0)**：控制环空转，清积分，目标冻结在当前位置，不下发。
- **TRACK(1)**：视觉闭环。PID(位置) + 视觉速度前馈 + 死区 + 抗饱和 + 限速。
- **MANUAL(2)**：忽略视觉，直接以 `manual_yaw/manual_pitch` 为目标（经限速），用于机械检查。
- **STEP_TEST(3)**：Yaw 输出 ±`step_amp` 方波（经限速变成梯形），Pitch 回 0，用于录阶跃响应曲线辨识参数。

### 5.5 链路保护 / 遥测 / 电机 / 轴开关

| ID | 名称 | 默认 | 范围 | int | 说明 |
|---|---|---|---|---|---|
| `0x0047` | timeout_ms | 1000 | 100..10000 | ✓ | 视觉断流超时：超时后冻结目标原地平滑停止、积分缓慢泄漏 |
| `0x0048` | coast_ms | 300 | 0..2000 | ✓ | 丢目标滑行窗口：窗口内保持最后位置、速度按 tau=150ms 指数衰减 |
| `0x0049` | telem_ms | 20 | 10..1000 | ✓ | 遥测周期（ms），20=50Hz |
| `0x004A` | motor_rpm | 20 | 1..200 | ✓ | 电机位置模式速度（rpm）。**调试期建议 ≤20，确认方向后再逐步加** |
| `0x004B` | motor_acc | 50 | 0..255 | ✓ | 电机加速度档 |
| `0x0050` | yaw_en | 1 | 0..1 | ✓ | Yaw 轴单独开关 |
| `0x0051` | pitch_en | 1 | 0..1 | ✓ | Pitch 轴单独开关 |
| `0x0052` | slew_dps | 240.0 | 10..3000 | | 目标角变化率限制（度/秒），防甩飞 |

断流行为时间线（默认参数）：
```
丢目标 ──0~300ms──> 滑行：保持最后观测位置，速度指数衰减（云台平滑滑停）
       ──300~1000ms──> 继续滑行（MCU 侧衰减）
       ──>1000ms──> 超时：冻结目标、停发指令、积分泄漏，电机走完最后一段即停
恢复供帧 ──> 清微分状态、保留积分，无扰恢复跟踪
```

---

## 6. 固件运行时序（供上位机理解数据）

| 环 | 频率 | 位置 |
|---|---|---|
| 控制环（PID+前馈+死区+抗饱和+限速+CAN 下发） | 200 Hz | TIM6 硬件定时器中断（绝对无阻塞） |
| 电机位置回读 | Yaw 50Hz / Pitch 每轴 25Hz | 控制 ISR 内轮转请求 |
| 遥测 | 50 Hz（可调） | 主循环，DMA 非阻塞发送 |
| 视觉帧 | ~30 Hz | MaixCAM → DMA+IDLE 接收 |

CAN 侧（不属于串口协议，仅供排查）：FDCAN1 `PD0`(RX)/`PD1`(TX)，1Mbps 经典帧扩展 ID，
`PC15` 输出高电平使能收发器 5V。电机 ZDT X42S：`ZDT_YAW=1, ZDT_R_PITCH=2, ZDT_L_PITCH=3`，
指令 3200 脉冲/圈，回读 65536 单位/圈。**CAN 协议与 PC15 逻辑未改动。**

---

## 7. 已验证的帧示例（可直接用作前端测试向量）

以下每帧的校验和均按 §2.1 算法计算并复核。

### 7.1 SET_PARAM：kp_yaw(0x0001) = 120.0

```
AA 55 06 02 01 00 00 00 F0 42 3B B7 5A
```
载荷：`01 00`（id=0x0001）+ `00 00 F0 42`（f32 120.0）。CK_A=0x3B，CK_B=0xB7。

### 7.2 上述写入成功的 ACK（回读 120.0）

```
AA 55 07 06 01 00 00 00 00 F0 42 40 B2 5A
```
载荷：`01 00`（ref_id）+ `00`（status=OK）+ `00 00 F0 42`（value=120.0）。

### 7.3 ACK 超范围拒绝（status=2，value=当前值 100.0）

```
AA 55 07 06 01 00 02 00 00 C8 42 1A 88 5A
```

### 7.4 GET_PARAM：读 kp_yaw

```
AA 55 02 03 01 00 06 00 5A
```

### 7.5 GET_PARAMS（空载荷）

```
AA 55 00 04 04 04 5A
```

### 7.6 CMD：PING

```
AA 55 05 08 01 00 00 00 00 0E 0C 5A
```

### 7.7 CMD：ZERO 全部轴

```
AA 55 05 08 02 00 00 00 00 0F 0F 5A
```

### 7.8 SET_PARAM：mode(0x0042) = 2（MANUAL）

```
AA 55 06 02 42 00 00 00 00 40 8A 06 5A
```

### 7.9 VISION：ts=1000, ex=0.25, ey=-0.1, vx=0.5, vy=0, flags=1

```
AA 55 15 01 E8 03 00 00 00 00 80 3E CD CC CC BD 00 00 00 3F 00 00 00 00 01 21 0F 5A
```

### 7.10 TELEMETRY：t=123456ms, mode=1, enable=1, flags=1, fps=30,
ex=0.25, ey=-0.1, vx=0.5, vy=0, yaw=10°, pitch=-5°, err=(7.5,-2.5)°, out=(15,-4)°, tgt=(14,-3.5)°

```
AA 55 38 07 40 E2 01 00 01 01 01 1E
00 00 80 3E CD CC CC BD 00 00 00 3F 00 00 00 00
00 00 20 41 00 00 A0 C0 00 00 F0 40 00 00 20 C0
00 00 70 41 00 00 80 C0 00 00 60 41 00 00 60 C0
25 D3 5A
```
（共 63 字节；CK_A=0x25，CK_B=0xD3）

---

## 8. WebSerial 上位机实现指南（Google AI Studio 提示词素材）

### 8.1 连接流程

```javascript
const port = await navigator.serial.requestPort();
await port.open({ baudRate: 460800, dataBits: 8, stopBits: 1, parity: "none" });
// 连接后立即：
write(buildFrame(0x04, new Uint8Array(0)));   // GET_PARAMS → 收 PARAMS 同步全部滑条
// 之后持续读流：TELEMETRY 画波形；ACK 更新滑条生效值/提示错误
```

### 8.2 接收解析状态机（字节流 → 帧，抗断帧/粘包）

```javascript
// 状态: 0=找AA 1=找55 2=LEN 3=TYPE 4=载荷 5=CKA 6=CKB 7=帧尾
function makeParser(onFrame) {
  let st = 0, len = 0, type = 0, idx = 0, ca = 0, cb = 0;
  let pl = new Uint8Array(255);
  return function feed(bytes) {
    for (const b of bytes) {
      switch (st) {
        case 0: if (b === 0xAA) st = 1; break;
        case 1: st = (b === 0x55) ? 2 : 0; break;
        case 2: len = b; idx = 0; st = 3; break;
        case 3: type = b; st = (len === 0) ? 5 : 4; break;
        case 4: pl[idx++] = b; if (idx >= len) st = 5; break;
        case 5: ca = b; st = 6; break;
        case 6: cb = b; st = 7; break;
        case 7: {
          if (b === 0x5A) {
            const body = new Uint8Array(2 + len);
            body[0] = len; body[1] = type; body.set(pl.subarray(0, len), 2);
            const [a, x] = checksum(body);
            if (a === ca && x === cb) onFrame(type, pl.slice(0, len));
          }
          st = 0; break;
        }
      }
    }
  };
}

// 读循环
const reader = port.readable.getReader();
const feed = makeParser(onFrame);
while (true) { const { value, done } = await reader.read(); if (done) break; feed(value); }
```

### 8.3 载荷编解码（DataView，全部小端）

```javascript
// SET_PARAM
function setParam(id, value) {
  const p = new Uint8Array(6), dv = new DataView(p.buffer);
  dv.setUint16(0, id, true); dv.setFloat32(2, value, true);
  return buildFrame(0x02, p);
}
// CMD
function cmd(c, arg = 0) {
  const p = new Uint8Array(5), dv = new DataView(p.buffer);
  dv.setUint8(0, c); dv.setFloat32(1, arg, true);
  return buildFrame(0x08, p);
}
// TELEMETRY 解码
function parseTelemetry(pl) {
  const dv = new DataView(pl.buffer, pl.byteOffset, pl.byteLength);
  return {
    t: dv.getUint32(0, true), mode: dv.getUint8(4), enable: dv.getUint8(5),
    flags: dv.getUint8(6), fps: dv.getUint8(7),
    ex: dv.getFloat32(8, true), ey: dv.getFloat32(12, true),
    vx: dv.getFloat32(16, true), vy: dv.getFloat32(20, true),
    yaw: dv.getFloat32(24, true), pitch: dv.getFloat32(28, true),
    errYaw: dv.getFloat32(32, true), errPitch: dv.getFloat32(36, true),
    outYaw: dv.getFloat32(40, true), outPitch: dv.getFloat32(44, true),
    tgtYaw: dv.getFloat32(48, true), tgtPitch: dv.getFloat32(52, true),
  };
}
// ACK 解码
function parseAck(pl) {
  const dv = new DataView(pl.buffer, pl.byteOffset, pl.byteLength);
  return { refId: dv.getUint16(0, true), status: dv.getUint8(2), value: dv.getFloat32(3, true) };
}
// PARAMS 解码
function parseParams(pl) {
  const dv = new DataView(pl.buffer, pl.byteOffset, pl.byteLength);
  const n = dv.getUint16(0, true), out = {};
  for (let i = 0; i < n; i++) out[dv.getUint16(2 + 6 * i, true)] = dv.getFloat32(4 + 6 * i, true);
  return out;   // { 0x0001: 100.0, ... }
}
```

### 8.4 前端功能建议

1. **连接区**：选串口 → 自动 GET_PARAMS → 按 §5 参数表生成滑条/输入框（显示默认值与范围）。
2. **调参区**：滑条改动 → SET_PARAM → 等 ACK；status=0 用回读值刷新滑条，status=2 弹提示并回滚。
   建议 100ms 节流合并拖动中的连续写。
3. **波形区**：50Hz 遥测滚动曲线（最近 10~30s），至少支持 `yaw/tgt_yaw`、`err_yaw`、`out_yaw` 三组；
   显示 mode/enable/fps/link 状态灯。
4. **模式区**：IDLE/TRACK/MANUAL/STEP_TEST 四按钮（SET mode）+ enable 开关；
   MANUAL 两个目标角滑条；STEP_TEST 幅值/周期输入。
5. **命令区**：PING（显示往返时间）、ZERO（选轴）、CLEAR_PROTECT、DEFAULTS。
6. **安全**：页面加载默认把 mode 显示为当前值；提供"急停"大按钮 = SET enable=0。

---

## 9. 注意事项 / 已知边界

1. **三方波特率必须同为 460800**。改波特率需同时改 `usart.c`、`track_target.py` 与本文档。
2. 参数**掉电不保存**；每次上电后上位机应重新 GET_PARAMS 同步。
3. 上位机与 MaixCAM 同时接在同一串口总线上时，两者都会收到 MCU 的遥测/ACK——
   解析器按 TYPE 过滤即可，互不干扰；但**避免两方同时发 SET_PARAM**。
4. 视觉端与 MCU 的丢目标保护是两级串联：视觉 coasting(0.35s) → MCU coast(0.3s)/timeout(1s)。
5. `motor_rpm` 默认 20rpm（120°/s）是调试保护值；方向与参数验证完成前不要超过 100rpm。
6. 固件接收有 ORE/FE/NE/PE 错误自动恢复（清标志 + 重启 DMA），链路异常不会静默死亡；
   遥测 flags/fps 可用于判断视觉链路质量。
7. H723 D-Cache：串口 DMA 缓冲位于 D2 SRAM 非 Cache 区（MPU region1），无一致性风险；
   控制 ISR 内所有 CAN 下发先查 TX FIFO 空位，**绝对无阻塞**。
