"use strict";

const TOPIC = "pawbo/robot01";
const BROKER = "wss://d6d9f116.ala.asia-southeast1.emqxsl.com:8084/mqtt";
const HEARTBEAT_MS = 4500;
const SERVO_DIRECTION_KEY = TOPIC + "/servo-invert";
const CALIBRATION_DEADBAND_KEY = TOPIC + "/calibration-deadband";
const ui = Object.fromEntries(
  [...document.querySelectorAll("[id]")].map((element) => [element.id, element])
);
const pending = new Map();
const motions = {
  stand_up: "ลุกขึ้นยืน", lie_down: "นอน", check_feet: "ยกขาทีละขา", walk_forward: "เดินหน้า", dance: "เต้น",
  show_lying_tap: "นอนยั่วยวน", show_wave: "ยืนยกมือทักทาย",
  show_bow: "ยืนโค้งขอบคุณ", show_turtle: "เต่าตะกุย", show_sway: "ยืนเอนสี่มุม"
};
const bodyPostures = [[ui.standUp, "stand_up"], [ui.lieDown, "lie_down"]];
const showMotions = [[ui.showTap, "show_lying_tap"], [ui.showWave, "show_wave"],
  [ui.showBow, "show_bow"], [ui.showTurtle, "show_turtle"], [ui.showSway, "show_sway"]];
const legNames = {FL: "หน้าซ้าย", FR: "หน้าขวา", RL: "หลังซ้าย", RR: "หลังขวา"};
const gaitPhases = {
  Stand: "ตั้งท่ายืน",
  "Set front stand yaw": "จัดมุมข้อโคนคู่หน้า",
  "Set rear stand yaw": "จัดมุมข้อโคนคู่หลัง",
  "Crouch front left": "ย่อหน้าซ้าย",
  "Raise rear right": "ยกตัวด้วยขวาหลัง",
  "Crouch front right": "ย่อหน้าขวา",
  "Raise rear left": "ยกตัวด้วยซ้ายหลัง",
  "Level the stance": "คืนท่ายืน",
  "Set support yaw": "จัดมุมซ้าย–ขวาของขาค้ำ",
  "Shift weight": "ถ่ายน้ำหนักไปยังขารับ",
  "Lift foot": "ยกขา",
  "Hold foot": "ค้างขา",
  "Place foot forward": "พาเท้าไปข้างหน้า",
  "Lower foot": "วางเท้า",
  "Load foot": "ลงน้ำหนักที่เท้า",
  "Advance body": "ขยับลำตัวตาม",
  "Dance sweep": "กวาดขาที่ลอย",
  "Hold dance accent": "ค้างขาที่จังหวะกวาดสุด",
  "Dance return": "หันขากลับก่อนวาง",
  "Lower chassis": "ลดลำตัวลง",
  "Tap foot": "แตะเท้า",
  "Lift to tap": "ยกเท้าเตรียมสะกิด",
  "Touch down": "แตะพื้น",
  "Pause after two taps": "ครบสองจังหวะ เปลี่ยนขา",
  "Bow": "โค้งตัว",
  "Deeper bow": "โค้งลงอีกระดับ",
  "Hold bow": "ค้างท่าโค้ง",
  "Lean toward corner": "เอนตัวไปทาง",
  "Hold corner lean": "ค้างท่าเอน",
  "Blink": "กะพริบตา",
  "Turtle paddle 1": "เต่าตะกุย รอบ 1/3",
  "Turtle paddle 2": "เต่าตะกุย รอบ 2/3",
  "Turtle paddle 3": "เต่าตะกุย รอบ 3/3",
  "Return to stand": "กลับท่ายืน"
};
const servoPresets = [[ui.servoZero, 0], [ui.servoMax, 180]];
const savedDirections = readServoDirections();
const servos = Array.from({length: 8}, (_, index) => {
  const row = ui["servo-row"].content.firstElementChild.cloneNode(true);
  const check = row.querySelector(".servo-select");
  const invert = row.querySelector(".servo-invert");
  const angle = row.querySelector("[type=number]");
  const role = row.querySelector(".servo-role");
  const shortcuts = [...row.querySelectorAll("[data-shortcut]")];
  const legPoses = [...row.querySelectorAll("[data-leg-pose]")];
  row.querySelector(".servo-name").textContent = "Servo " + (index + 1);
  angle.setAttribute("aria-label", "มุม Servo " + (index + 1));
  invert.setAttribute("aria-label", "กลับทิศ Servo " + (index + 1));
  invert.checked = savedDirections[index] === true;
  ui["servo-rows"].append(row);
  return {check, invert, angle, role, shortcuts, legPoses, servo: index + 1};
});
const servoPoints = [...ui["servo-map"].querySelectorAll(".servo-point")].map((button) => ({
  button, joint: button.dataset.role, defaultServo: Number(button.dataset.servo)
}));
const captures = [...document.querySelectorAll("[data-capture]")];
const calibrationFields = [ui.calibrationMin, ui.calibrationStand, ui.calibrationMax, ui.calibrationTarget];
const calibrationDrafts = new Map();
const calibrationErrors = {
  CALIBRATION_INACTIVE: "PWM หยุดแล้ว กดเริ่มจูนอีกครั้ง",
  CALIBRATION_MOVING: "รอให้พัลส์ถึงเป้าหมายก่อนกดจำค่าหรือปรับละเอียด",
  CALIBRATION_RANGE: "ถึงขอบช่วงพัลส์ 1000–2000 µs แล้ว",
  CALIBRATION_STORAGE: "ESP32 เปิดพื้นที่บันทึกค่าจูนไม่ได้",
  CALIBRATION_STAND_MISSING: "บันทึกค่าจูนอย่างน้อยหนึ่งตัวก่อนใช้ท่ายืนเพื่อจูน",
  DANCE_SUPPORT_RANGE: "บันทึกค่าจูน Servo 8 แล้วตั้งข้อโคนขวาหลังให้อยู่ในช่วงที่บันทึกไว้",
  INVALID_CALIBRATION: "ตรวจท่ายืน ขอบ − ขอบ + และเป้าหมายอีกครั้ง",
  CALIBRATION_BUSY: "กำลังจูน Servo อยู่ กด STOP ก่อนสั่งท่า",
  INVERT_STORAGE: "ESP32 บันทึกการกลับทิศไม่ได้",
  IDLE_RELEASE_STORAGE: "ESP32 บันทึกการปล่อย Servo อัตโนมัติไม่ได้",
  INVALID_IDLE_RELEASE: "เวลารอในท่านอนต้องเป็นจำนวนเต็ม 1–30 วินาที",
  MOTION_BUSY: "หุ่นกำลังขยับหรือจูนตัวอื่นอยู่",
  SERVO_NOT_CALIBRATED: "เลือกโหมดทดลองท่า หรือบันทึกค่าจูนให้ครบก่อนเล่นท่าปกติ",
  POSTURE_NOT_CALIBRATED: "บันทึกค่าจูน Servo ให้ครบทั้ง 8 ตัวก่อนสั่งลุกขึ้นยืนหรือนอน",
  SHOW_NOT_CALIBRATED: "บันทึกค่าจูน Servo ให้ครบทั้ง 8 ตัวก่อนเล่นท่าโชว์",
  LEG_NOT_CALIBRATED: "บันทึกค่าจูนข้อโคนและข้อปลายของขานี้ลง ESP32 ก่อนสั่งท่า",
  SERVO_DRIVER: "ESP32 ส่ง PWM ไม่สำเร็จ ตรวจไฟและสาย PCA9685",
  STALE_COMMAND: "คำสั่งหมดอายุ ตรวจเวลาเครื่องและการเชื่อมต่อก่อนลองอีกครั้ง"
};
let tuning = false;
let tuneServo = 1;
let calibrationPulseEdited = false;
let client;
let robot;
let lastStatusAt = 0;
let alarmDirty = false;
let eyesDirty = false;
let directionsDirty = false;
let trialDefaultSession;
let idleReleaseDraft = null;
let lyingReleaseDraft = null;
const savedCalibrationDeadband = readCalibrationDeadband();
let calibrationDeadband = savedCalibrationDeadband ?? ui.calibrationDeadband.valueAsNumber;
ui.calibrationDeadband.value = String(calibrationDeadband);
ui["calibration-deadband-status"].textContent = savedCalibrationDeadband === null
  ? "ใช้ค่าเริ่มต้น " + calibrationDeadband + " µs"
  : "ค่าที่บันทึกในเบราว์เซอร์ " + calibrationDeadband + " µs";

function readCalibrationDeadband() {
  const input = ui.calibrationDeadband;
  try {
    const stored = localStorage.getItem(CALIBRATION_DEADBAND_KEY);
    if (stored && servoAngleAllowed(input, Number(stored))) return Number(stored);
  } catch {
    // The input default still works when browser storage is unavailable.
  }
  return null;
}

function readServoDirections() {
  try {
    const stored = JSON.parse(localStorage.getItem(SERVO_DIRECTION_KEY));
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

function saveServoDirections() {
  try {
    localStorage.setItem(SERVO_DIRECTION_KEY, JSON.stringify(servos.map(({invert}) => invert.checked)));
  } catch {
    feedback("ใช้การกลับทิศได้ในหน้านี้ แต่เบราว์เซอร์บันทึกไว้ให้ไม่ได้", true);
  }
}

function directionMask() {
  return servos.reduce((mask, {invert}, index) => mask | (invert.checked ? 1 << index : 0), 0);
}

function syncServoDirections(mask) {
  if (directionsDirty || !Number.isInteger(mask) || mask < 0 || mask > 255 || mask === directionMask()) return;
  servos.forEach(({invert}, index) => { invert.checked = Boolean(mask & (1 << index)); });
  saveServoDirections();
}

function feedback(text, error = false) {
  ui.feedback.textContent = text;
  ui.feedback.classList.toggle("offline", error);
}

function available() {
  return Boolean(client?.connected && robot?.online && robot.session &&
    lastStatusAt && performance.now() - lastStatusAt < HEARTBEAT_MS);
}

function timeLabel({hour, minute}) {
  return [hour, minute].map((part) => String(part).padStart(2, "0")).join(":");
}

function changeView() {
  const servoView = ["#servos", "#servo-panel"].includes(location.hash);
  const systemView = ["#system", "#system-panel"].includes(location.hash);
  const motionView = !servoView && !systemView;
  ui.top.dataset.view = servoView ? "servos" : systemView ? "system" : "motion";
  ui["motion-panel"].hidden = !motionView;
  ui["servo-panel"].hidden = !servoView;
  ui["system-panel"].hidden = !systemView;
  ui.settings.hidden = !motionView;
  ui["motion-tab"].setAttribute("aria-current", motionView ? "page" : "false");
  ui["servo-tab"].setAttribute("aria-current", servoView ? "page" : "false");
  ui["system-tab"].setAttribute("aria-current", systemView ? "page" : "false");
}

function jointLabel(joint) {
  return legNames[joint.slice(0, 2)] + " · " + (joint[2] === "Y" ? "ข้อโคน" : "ข้อปลาย");
}

function syncServoMap(reportedRoles) {
  const valid = Array.isArray(reportedRoles) && reportedRoles.length === servos.length &&
    servoPoints.every(({joint}) => reportedRoles.includes(joint));
  for (const {button, joint, defaultServo} of servoPoints) {
    const servo = valid ? reportedRoles.indexOf(joint) + 1 : defaultServo;
    if (button.dataset.servo !== String(servo)) {
      button.dataset.servo = String(servo);
      button.querySelector("strong").textContent = servo;
      button.querySelector("span").textContent = "CH" + (servo - 1);
    }
    const {check, angle, role} = servos[servo - 1];
    const position = jointLabel(joint);
    const label = "Servo " + servo + " · " + position + " · CH" + (servo - 1);
    if (button.getAttribute("aria-label") !== label) button.setAttribute("aria-label", label);
    const detail = position + " · " + angle.min + "–" + angle.max + "°";
    if (role.textContent !== detail) role.textContent = detail;
    const selected = String(tuning ? servo === tuneServo : check.checked);
    if (button.getAttribute("aria-pressed") !== selected) button.setAttribute("aria-pressed", selected);
  }
}

function syncServoRanges(online) {
  for (const {servo, angle, invert} of servos) {
    const range = online ? robot.servo_limits?.[servo - 1] : undefined;
    const valid = Array.isArray(range) && range.length === 2 &&
      range.every(Number.isInteger) && range[0] >= 0 && range[0] <= range[1] && range[1] <= 180;
    const [low, high] = valid ? range : online ? [75, 105] : [0, 180];
    const [minimum, maximum] = invert.checked ? [180 - high, 180 - low] : [low, high];
    if (Number(angle.min) === minimum && Number(angle.max) === maximum) continue;
    const previous = angle.valueAsNumber;
    angle.min = String(minimum);
    angle.max = String(maximum);
    angle.value = String(Math.max(minimum, Math.min(maximum, Number.isFinite(previous) ? previous : 90)));
  }
}

function servoAngleAllowed(input, value) {
  return Number.isInteger(value) && value >= Number(input.min) && value <= Number(input.max);
}

function servoTarget({invert}, angle) {
  return invert.checked ? 180 - angle : angle;
}

function paintServoShortcuts({angle, shortcuts, servo}, enabled) {
  const minimum = Number(angle.min);
  const maximum = Number(angle.max);
  const values = [minimum, Math.round((minimum + maximum) / 2), maximum];
  shortcuts.forEach((button, index) => {
    const value = values[index];
    const title = button.dataset.shortcut + " " + value + "°";
    if (button.textContent !== title) {
      button.textContent = title;
      button.setAttribute("aria-label", "ทดสอบ Servo " + servo + " " + title);
      button.value = String(value);
    }
    button.disabled = !enabled;
  });
}

function servoLeg(servo) {
  return robot?.servo_roles?.[servo - 1]?.slice(0, 2);
}

function paintLegPoses({servo, legPoses}, enabled) {
  const leg = servoLeg(servo);
  const roles = robot?.servo_roles;
  const ready = Boolean(legNames[leg]) && ["Y", "P"].every((joint) =>
    robot.servo_calibration?.[roles.indexOf(leg + joint)]?.length === 4);
  for (const button of legPoses) {
    button.disabled = !enabled || !ready;
    button.setAttribute("aria-label", legNames[leg]
      ? button.textContent + " ขา" + legNames[leg] : button.textContent);
  }
}

function calibrationValues() {
  return calibrationDrafts.get(tuneServo) ?? robot?.servo_calibration?.[tuneServo - 1] ?? [null, null, null, null];
}

function currentCalibrationPulse() {
  return available() && robot.active_servo === tuneServo ? robot.calibration_pulse || 0 : 0;
}

function paintCalibration(online, pendingCalibration) {
  ui.servoTestMode.setAttribute("aria-pressed", String(!tuning));
  ui.servoTuneMode.setAttribute("aria-pressed", String(tuning));
  ui["servo-test-controls"].hidden = tuning;
  ui["servo-tune-controls"].hidden = !tuning;
  if (!tuning) return;

  const joint = servoPoints.find(({button}) => Number(button.dataset.servo) === tuneServo)?.joint;
  const yaw = joint?.endsWith("Y");
  const values = calibrationValues();
  const [low, stand, high, target] = values;
  const allCaptured = values.every(Number.isInteger);
  const legacyReverse = 2 * stand - target;
  const reverseFits = robot?.foot_check_available === true || !yaw ||
    (legacyReverse >= low && legacyReverse <= high);
  const valid = allCaptured && low < stand && stand < high &&
    target >= low && target <= high && target !== stand && reverseFits;
  const pulse = currentCalibrationPulse();
  const targetPulse = pulse ? (robot.calibration_target_pulse || pulse) : 0;
  const moving = pulse !== targetPulse;
  const standing = online && robot.calibration_standing === true;
  const settingStand = online && robot.calibration_standing_pending === true;
  const canTune = online && robot.calibration_ready === true && !robot.fault &&
    !["ALARM_ACTIVE", "FAULT"].includes(robot.robot_state) && !robot.active_motion;
  const occupied = online && robot.active_servo_count > 0 && !robot.calibration_pulse && !standing;
  const savedCount = robot?.servo_calibration?.filter(Boolean).length ?? 0;
  const switchingWhileMoving = online && !pulse && robot.calibration_pulse > 0 &&
    (robot.calibration_target_pulse || robot.calibration_pulse) !== robot.calibration_pulse && standing;

  ui.calibrationTitle.textContent = "จูน Servo " + tuneServo + (joint ? " · " + jointLabel(joint) : "");
  ui.calibrationProgress.textContent = "บันทึกแล้ว " + savedCount + "/8 ตัว";
  ui.calibrationTargetLabel.textContent = yaw ? "เท้าก้าวไปหน้า" : "ปลายเท้ายกพ้นพื้น";
  ui.calibrationTargetButton.textContent = yaw ? "จำท่าก้าว" : "จำท่ายก";
  ui.calibrationPulse.textContent = moving ? pulse + " → " + targetPulse + " µs" : pulse ? pulse + " µs" :
    settingStand ? "กำลังตั้งท่ายืน" : standing && robot.servo_calibration?.[tuneServo - 1]
      ? "ค้างท่ายืน" : "PWM ปิด";
  ui.calibrationStart.textContent = pulse ? "เริ่มแล้ว" : "เริ่มจูน";
  calibrationFields.forEach((field, index) => { field.textContent = values[index] == null ? "—" : values[index] + " µs"; });
  const supportsCalibrationStand = online && Object.hasOwn(robot, "calibration_standing");
  ui.calibrationStandAll.disabled = !canTune || !supportsCalibrationStand || pendingCalibration || settingStand || !savedCount;
  ui.calibrationRelease.disabled = !online || (!robot.active_servo_count && !standing && !pendingCalibration);
  const canPosition = canTune && !pendingCalibration && !settingStand && !switchingWhileMoving && !occupied;
  const canJog = canPosition && pulse > 0 && !moving;
  const savedJoint = robot?.servo_calibration?.[tuneServo - 1];
  const supportsDanceCapture = online && joint === "RRY" && Object.hasOwn(robot, "dance_support_pulse");
  ui["dance-support-calibration"].hidden = !supportsDanceCapture;
  ui.saveDanceSupport.disabled = !supportsDanceCapture || !canJog || !savedJoint ||
    pulse < savedJoint[0] || pulse > savedJoint[2];
  if (supportsDanceCapture) {
    ui["dance-support-pulse"].textContent = robot.dance_support_pulse
      ? "มุมตั้งฉากที่บันทึกไว้ " + robot.dance_support_pulse + " µs"
      : "รองลำตัว ตั้งข้อโคนขวาหลังให้ตั้งฉาก แล้วกดบันทึก";
  }
  ui.calibrationStart.disabled = !canPosition || pulse > 0;
  ui.calibrationMinus.disabled = !canJog || pulse <= 1000;
  ui.calibrationPlus.disabled = !canJog || pulse >= 2000;
  const directPulse = ui.calibrationSetPulse;
  if (!calibrationPulseEdited) {
    const value = String(targetPulse || robot?.servo_calibration?.[tuneServo - 1]?.[1] || 1500);
    if (directPulse.value !== value) directPulse.value = value;
  }
  directPulse.disabled = !canPosition;
  ui.calibrationSet.disabled = directPulse.disabled;
  ui.calibrationSliderValue.textContent = directPulse.value + " µs";
  for (const button of captures) button.disabled = !canJog;
  ui.calibrationSave.disabled = !canPosition || moving || !valid ||
    !calibrationDrafts.has(tuneServo) || (!pulse && (standing || robot?.calibration_pulse > 0));
  const note = !online ? "รอเชื่อมต่อกับ Pawbo" :
    !Array.isArray(robot.servo_calibration) ? "ต้องใช้ PawboControl รุ่นที่รองรับการจูนผ่านเว็บ" :
    robot.calibration_ready !== true ? "ESP32 เปิดพื้นที่บันทึกค่าจูนไม่ได้" :
    settingStand ? "กำลังตั้งท่ายืนและถ่ายน้ำหนักแนวทแยง" :
    switchingWhileMoving ? "รอให้ Servo ตัวก่อนถึงค่าที่สั่ง แล้วเริ่มจูนตัวนี้" :
    occupied ? (robot.holding_position ? "กด STOP เพื่อปล่อยเซอร์โวก่อนเริ่มจูน" : "รอท่าจบหรือกด STOP ก่อนเริ่มจูน") :
    moving ? "ESP32 กำลังไล่พัลส์ รอให้ถึงเป้าหมายก่อนกดจำค่า" :
    allCaptured && !valid ? (reverseFits ? "ท่ายืนต้องอยู่ระหว่างขอบทั้งสอง และเป้าหมายต้องอยู่ในช่วงและต่างจากท่ายืน" :
      "เฟิร์มแวร์เดิมกำหนดระยะก้าวและถอยเท่ากัน อัปโหลด PawboControl รุ่นล่าสุดเพื่อใช้ขอบที่วัดจริง") :
    standing ? "ข้อที่จูนแล้วจะค้างท่ายืน เลือกตัวจากผังแล้วเริ่มจูน กดปล่อยทุกตัวเมื่อรองลำตัวแล้ว" :
    pulse ? "Servo กำลังค้างตำแหน่ง กด STOP เพื่อปล่อย" :
    supportsCalibrationStand && !savedCount ? calibrationErrors.CALIBRATION_STAND_MISSING :
    "บันทึกแล้ว ESP32 จะใช้ค่าจูนนี้กับท่าเดินและเต้น";
  if (ui.calibrationNote.textContent !== note) ui.calibrationNote.textContent = note;
}

function paint() {
  const online = available();
  const state = online ? robot.robot_state : null;
  const pendingActions = [...pending.values()];
  const pendingCalibration = pendingActions.some(({action}) => action.startsWith("cal_"));
  const pendingInvert = pendingActions.some(({action}) => action === "save_servo_invert");
  const pendingRoutine = pendingActions.some(({action}) => Boolean(motions[action]));
  const pendingIdleRelease = pendingActions.some(({action}) => action === "save_idle_release");
  const pendingLegPose = pendingActions.some(({action}) => action === "set_leg_pose");
  const readyForMotion = online && !robot.fault && state !== "ALARM_ACTIVE" &&
    !robot.active_motion && !pendingCalibration && !pendingLegPose;
  const motion = readyForMotion && !robot.calibration_pulse && !robot.calibration_standing;
  const supportsGroups = online && Array.isArray(robot.servo_roles);
  const supportsTrial = online && robot.motion_trial_available === true;
  const supportsLegPoses = online && robot.leg_pose_available === true;
  if (online && !supportsTrial) ui.motionTrial.checked = false;
  if (supportsTrial && trialDefaultSession !== robot.session) {
    trialDefaultSession = robot.session;
    ui.motionTrial.checked = robot.motion_calibrated !== true;
  }
  const trial = supportsTrial && ui.motionTrial.checked;
  const chosen = servos.filter(({check}) => check.checked).length;
  ui.connect.disabled = Boolean(client);
  ui.disconnect.disabled = !client;
  ui.online.textContent = online ? "ออนไลน์" :
    !client?.connected ? "เว็บยังไม่ได้เชื่อมต่อ Broker" :
    robot?.online === false ? "หุ่นรายงานว่าออฟไลน์ · เว็บยังต่อ Broker" :
    lastStatusAt ? "สถานะหุ่นขาดหาย · เว็บยังต่อ Broker" :
    "เว็บต่อ Broker แล้ว · รอสถานะสดจากหุ่น";
  ui.online.classList.toggle("online", online);
  ui.online.classList.toggle("offline", !online && Boolean(client?.connected));
  ui.state.textContent = state ? [state, robot.fault].filter(Boolean).join(" · ") : "—";
  ui.servoState.textContent = online
    ? robot.fault ? "ตรวจสอบ PCA9685" :
      robot.active_motion ? motions[robot.active_motion] :
      robot.calibration_pulse ? "จูน Servo " + robot.active_servo + " / " + robot.calibration_pulse + " µs" :
      robot.calibration_standing_pending ? "กำลังตั้งท่ายืนเพื่อจูน" :
      robot.calibration_standing ? "ค้างท่ายืนเพื่อจูน " + robot.active_servo_count + " ตัว" :
      robot.holding_position ? "ค้างตำแหน่ง " + robot.active_servo_count + " ตัว · กด STOP เพื่อปล่อย" :
      robot.active_servo_count > 1 ? robot.active_servo_count + " ตัว · PWM เปิด" :
      robot.active_servo ? "Servo " + robot.active_servo + " / " + robot.target_angle + "°" : "PWM ปิด"
    : "—";
  ui.signal.textContent = online ? robot.wifi_rssi + " dBm / " + robot.uptime_s + " วินาที" : "—";
  ui.clock.textContent = online ? robot.clock_synced ? "ซิงก์แล้ว" : "รอซิงก์" : "—";
  ui.alarmState.textContent = online && robot.alarm
    ? timeLabel(robot.alarm) + (robot.alarm.ringing ? " · กำลังดัง" : robot.alarm.enabled ? " · เปิด" : " · ปิด")
    : "—";
  ui.eyeState.textContent = online ? ui.eyes.options[robot.eye_style]?.textContent ?? "—" : "—";
  if (online && robot.alarm && !alarmDirty) {
    ui.alarmTime.value = timeLabel(robot.alarm);
    ui.alarmEnabled.checked = robot.alarm.enabled;
  }
  if (online && !eyesDirty && ui.eyes.options[robot.eye_style]) {
    ui.eyes.value = String(robot.eye_style);
  }
  syncServoRanges(online);
  syncServoMap(online ? robot.servo_roles : undefined);
  for (const servo of servos) {
    servo.angle.disabled = !servo.check.checked;
    paintServoShortcuts(servo, motion && !pendingRoutine);
    paintLegPoses(servo, supportsLegPoses && motion && !pendingRoutine);
  }
  ui["leg-pose-note"].textContent = !online ? "เชื่อมต่อกับ Pawbo เพื่อใช้ท่าตามค่าจูน" :
    !supportsLegPoses ? "อัปโหลด PawboControl รุ่นล่าสุดเพื่อใช้ท่ายืนและยกขาลอย" :
    "บันทึกค่าจูนข้อโคนและข้อปลายของขานั้นเพื่อเปิดปุ่มยืนและยกขาลอย ขาจะค้างท่า กด STOP เพื่อปล่อย";
  const supportsInvert = online && Object.hasOwn(robot, "servo_invert_mask");
  const invertSaved = supportsInvert && robot.servo_invert_mask === directionMask();
  ui.saveServoInvert.disabled = !supportsInvert || robot.calibration_ready !== true || pendingInvert || invertSaved;
  const invertNote = !online ? "เชื่อมต่อกับ Pawbo เพื่อบันทึกการกลับทิศ" :
    !supportsInvert ? "อัปโหลด PawboControl รุ่นล่าสุดเพื่อบันทึกการกลับทิศลง ESP32" :
    robot.calibration_ready !== true ? "ESP32 เปิดพื้นที่บันทึกไม่ได้" :
    pendingInvert ? "กำลังบันทึกการกลับทิศ…" :
    invertSaved ? "การกลับทิศที่แสดงตรงกับค่าที่เก็บใน ESP32" :
    "ติ๊กกลับทิศแยกแต่ละตัวแล้วกดบันทึก ค่านี้จะใช้เมื่อสั่งมุมจากเว็บ";
  if (ui["servo-invert-note"].textContent !== invertNote) ui["servo-invert-note"].textContent = invertNote;
  ui.move.disabled = !motion || pendingRoutine || chosen === 0 || (!supportsGroups && chosen > 1);
  for (const [button, value] of servoPresets) {
    button.disabled = ui.move.disabled ||
      servos.some(({check, angle}) => check.checked && !servoAngleAllowed(angle, value));
  }
  ui.motionTrial.disabled = !supportsTrial || pendingRoutine || Boolean(robot.active_motion);
  const canSaveIdleRelease = online && typeof robot.idle_release_enabled === "boolean";
  const hasLyingDelay = canSaveIdleRelease && Number.isInteger(robot.lying_release_seconds);
  if (canSaveIdleRelease && !pendingIdleRelease && idleReleaseDraft === robot.idle_release_enabled) idleReleaseDraft = null;
  if (hasLyingDelay && !pendingIdleRelease && Number(lyingReleaseDraft) === robot.lying_release_seconds) lyingReleaseDraft = null;
  ui.idleRelease.checked = idleReleaseDraft ?? (canSaveIdleRelease && robot.idle_release_enabled);
  ui.idleRelease.disabled = !canSaveIdleRelease || !robot.calibration_ready || pendingIdleRelease;
  ui["lying-release-setting"].hidden = !hasLyingDelay;
  ui.lyingReleaseSeconds.disabled = !hasLyingDelay || ui.idleRelease.disabled;
  if (hasLyingDelay) {
    const seconds = lyingReleaseDraft ?? String(robot.lying_release_seconds);
    if (ui.lyingReleaseSeconds.value !== seconds) ui.lyingReleaseSeconds.value = seconds;
  }
  const validDelay = !hasLyingDelay || servoAngleAllowed(ui.lyingReleaseSeconds, ui.lyingReleaseSeconds.valueAsNumber);
  const dirtyIdleRelease = idleReleaseDraft !== null || (hasLyingDelay && lyingReleaseDraft !== null);
  ui.saveIdleRelease.disabled = ui.idleRelease.disabled || !validDelay || !dirtyIdleRelease;
  ui["idle-release-status"].textContent = !online ? "รอเชื่อมต่อกับ Pawbo" :
    !canSaveIdleRelease ? "อัปโหลด PawboControl รุ่นล่าสุดเพื่อใช้การตั้งค่านี้" :
    !robot.calibration_ready ? "ESP32 เปิดพื้นที่บันทึกไม่ได้" :
    pendingIdleRelease ? "กำลังบันทึกลง ESP32…" :
    !validDelay ? calibrationErrors.INVALID_IDLE_RELEASE :
    dirtyIdleRelease ? "กดบันทึกเพื่อใช้ค่าที่เลือก" :
    !robot.idle_release_enabled ? "ESP32 บันทึกไว้ให้ค้างท่าหลังจบ" :
    hasLyingDelay ? "บันทึกแล้ว · ท่านอน " + robot.lying_release_seconds + " วินาที · ท่ายืน 6 วินาที" :
    "ESP32 บันทึกไว้ให้ปล่อยอัตโนมัติ";
  ui.dance.disabled = pendingRoutine || !motion || (!trial && robot.motion_calibrated !== true);
  const supportsPostures = online && robot.body_posture_available === true;
  const postureReady = supportsPostures && robot.motion_calibrated === true;
  const canStand = motion || (readyForMotion && robot.staged_stand_available === true && !robot.calibration_standing_pending);
  ui.standUp.disabled = !canStand || pendingRoutine || !postureReady;
  ui.lieDown.disabled = !motion || pendingRoutine || !postureReady;
  const postureNote = ui["posture-note"];
  postureNote.textContent = !online || postureReady ? "" : !supportsPostures
    ? "อัปโหลด PawboControl รุ่นล่าสุดเพื่อใช้ปุ่มลุกขึ้นยืนและนอน"
    : calibrationErrors.POSTURE_NOT_CALIBRATED;
  postureNote.hidden = !postureNote.textContent;
  const supportsShows = online && robot.show_motions_available === true;
  const showReady = supportsShows && robot.motion_calibrated === true;
  for (const [button] of showMotions) button.disabled = !motion || pendingRoutine || !showReady;
  ui.showSway.disabled ||= robot?.corner_sway_available !== true;
  const showNote = ui["show-note"];
  showNote.textContent = !online || showReady ? "" : !supportsShows
    ? "อัปโหลด PawboControl รุ่นล่าสุดเพื่อใช้ท่าโชว์" : calibrationErrors.SHOW_NOT_CALIBRATED;
  showNote.hidden = !showNote.textContent;
  ui.dance.textContent = trial ? "ลองเต้น" : "เต้น";
  const activeLeg = online ? legNames[robot.motion_leg] : "";
  const gaitPhase = online ? gaitPhases[robot.motion_phase] : "";
  ui["motion-note"].textContent = !online ? "รอเชื่อมต่อกับ Pawbo" :
    !supportsGroups ? "อัปโหลด PawboControl รุ่นที่รองรับคำสั่งท่าทาง" :
    robot.active_motion === "stand_up" && robot.motion_frame === 0 ? "กำลังถ่ายน้ำหนักสลับซ้าย–ขวาเพื่อลุกขึ้น" :
    robot.active_motion && robot.motion_frame === 0 ? "กำลังเตรียม Servo ก่อนเริ่มท่า" :
    robot.active_motion ? (robot.motion_trial_active ? "กำลังทดลองท่า" : "กำลัง") + motions[robot.active_motion] +
      (robot.motion_frame > 0 ? " · จังหวะ " + robot.motion_frame + "/" + robot.motion_frame_total : "") +
      (activeLeg ? " · " + activeLeg : "") + (gaitPhase ? " · " + gaitPhase : "") :
    pendingRoutine ? "ส่งคำสั่งแล้ว รอหุ่นตอบกลับ" :
    trial ? "รองลำตัวไว้ก่อนกด โหมดนี้ใช้ค่าตั้งต้นกับข้อที่ยังไม่จูน" :
    supportsTrial && robot.motion_calibrated !== true ? "เปิดทดลองเต้นในตั้งค่าระบบเพื่อเต้นก่อนจูน" :
    robot.motion_calibrated !== true ? "คาลิเบรต Servo ทั้ง 8 ตัวในหน้า ตั้งค่า Servo ก่อนเล่นท่า" : "";
  ui["motion-note"].hidden = !ui["motion-note"].textContent;
  const note = ui["servo-range-note"];
  const manualNote = !online ? "" : robot.calibration_pulse || robot.calibration_standing
    ? "กด STOP เพื่อปล่อย Servo จากโหมดจูนก่อนสั่งมุม" :
    !supportsGroups ? "เฟิร์มแวร์รุ่นนี้สั่งได้ทีละตัว อัปโหลด PawboControl รุ่นล่าสุดเพื่อสั่งพร้อมกัน" : "";
  note.hidden = !manualNote;
  note.textContent = manualNote;
  ui.stop.disabled = !online;
  for (const element of [ui.alarmTime, ui.alarmEnabled, ui.save]) element.disabled = !online;
  for (const element of [ui.eyes, ui.applyEyes]) element.disabled = !online || robot?.alarm?.ringing === true;
  paintCalibration(online, pendingCalibration);
}

function clearPending() {
  if (pending.size) feedback("การเชื่อมต่อเปลี่ยนก่อนรับผลจากหุ่น", true);
  for (const command of pending.values()) clearTimeout(command.timer);
  pending.clear();
}

function receive(topic, data, packet) {
  let message;
  try {
    message = JSON.parse(data.toString());
  } catch {
    return;
  }
  if (!message || message.schema_version !== 1) return;
  if (topic === TOPIC + "/status" && message.device_id === "robot01") {
    if (message.online === false || (robot && message.session !== robot.session)) clearPending();
    robot = message;
    if (!packet.retain && message.online === true) {
      lastStatusAt = performance.now();
      syncServoDirections(message.servo_invert_mask);
    }
    else if (message.online === false) lastStatusAt = 0;
    paint();
    return;
  }
  if (topic !== TOPIC + "/ack" || packet.retain) return;
  const command = pending.get(message.command_id);
  if (!command) return;
  if (message.status === "accepted") {
    feedback(command.label + " · หุ่นรับคำสั่งแล้ว");
    return;
  }
  if (!["completed", "rejected", "failed"].includes(message.status)) return;
  clearTimeout(command.timer);
  pending.delete(message.command_id);
  if (message.status === "completed") {
    if (command.action === "cal_save") calibrationDrafts.delete(command.fields.servo);
    if (command.action === "save_servo_invert" && command.fields.mask === directionMask()) {
      directionsDirty = false;
    }
    if (command.action === "cal_set" && command.fields.servo === tuneServo &&
        ui.calibrationSetPulse.valueAsNumber === command.fields.pulse) calibrationPulseEdited = false;
    if (command.route === "alarm" &&
        ui.alarmTime.value === timeLabel(command.fields) &&
        ui.alarmEnabled.checked === command.fields.enabled) alarmDirty = false;
    if (command.route === "eyes" && Number(ui.eyes.value) === command.fields.style) eyesDirty = false;
    feedback(command.label + (["cal_save", "cal_dance_support", "save_servo_invert", "save_idle_release"].includes(command.action) ? " · บันทึกใน ESP32 แล้ว" :
      motions[command.action] ? " · ESP32 เริ่มเล่นท่าแล้ว" : " · หุ่นรับค่าแล้ว"));
  } else {
    const error = message.error_code === "INVALID_SERVO"
      ? "INVALID_SERVO · หุ่นปฏิเสธคำสั่ง ลองตรวจช่วงมุมและเวอร์ชันเฟิร์มแวร์"
      : calibrationErrors[message.error_code] ?? message.error_code ?? message.status;
    feedback(command.label + " · " + error, true);
  }
  paint();
}

ui.copyPasswordHint.addEventListener("click", async () => {
  const hint = ui.passwordHintText;
  try {
    await navigator.clipboard.writeText(hint.textContent);
    feedback("คัดลอก Hint แล้ว");
  } catch {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(hint);
    selection.removeAllRanges();
    selection.addRange(range);
    if (document.execCommand?.("copy")) {
      selection.removeAllRanges();
      feedback("คัดลอก Hint แล้ว");
    } else {
      feedback("เลือก Hint ให้แล้ว ใช้ปุ่มลัดคัดลอกได้เลย");
    }
  }
});

ui.connection.addEventListener("submit", (event) => {
  event.preventDefault();
  if (client) return;
  if (!globalThis.mqtt) {
    ui.broker.textContent = "โหลด MQTT.js ไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วเปิดหน้าใหม่";
    return;
  }
  const current = mqtt.connect(BROKER, {
    username: ui.username.value,
    password: ui.password.value,
    clean: true,
    protocolVersion: 4,
    connectTimeout: 7000,
    reconnectPeriod: 0,
    queueQoSZero: false
  });
  let brokerError = "";
  client = current;
  ui.broker.textContent = "กำลังเชื่อมต่อกับ Broker";
  paint();
  current.on("connect", () => {
    if (client !== current) return;
    ui.broker.textContent = "เชื่อมต่อกับ Broker แล้ว";
    current.subscribe([TOPIC + "/status", TOPIC + "/ack"], {qos: 1}, (error, grants) => {
      if (client !== current) return;
      if (error || grants?.length !== 2 || grants.some((grant) => grant.qos > 2)) {
        feedback("Broker ปฏิเสธการอ่าน status หรือ ACK ตรวจสิทธิ์บัญชีเว็บ", true);
        current.end(true);
      }
    });
    paint();
  });
  current.on("message", (topic, data, packet) => {
    if (client === current) receive(topic, data, packet);
  });
  current.on("error", (error) => {
    if (client === current) {
      brokerError = error.message;
      feedback("MQTT · " + brokerError, true);
    }
  });
  current.on("close", () => {
    if (client !== current) return;
    client = undefined;
    robot = undefined;
    lastStatusAt = 0;
    clearPending();
    ui.broker.textContent = brokerError
      ? "เว็บหลุดจาก Broker · " + brokerError
      : "เว็บตัดการเชื่อมต่อกับ Broker";
    paint();
  });
});
ui.disconnect.addEventListener("click", () => client?.end(true));

function send(route, action, fields, label) {
  if (!available()) {
    feedback("ยังไม่มีข้อมูลสดจากหุ่น ลองใหม่เมื่อหุ่นออนไลน์", true);
    return;
  }
  const id = [...crypto.getRandomValues(new Uint8Array(12))]
    .map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const command = {
    schema_version: 1,
    command_id: id,
    action,
    session: robot.session,
    issued_at: new Date().toISOString().slice(0, 19) + "Z",
    ...fields
  };
  const startsRoutine = Boolean(motions[action]);
  const legPose = action === "set_leg_pose";
  const idleSetting = action === "save_idle_release";
  const refreshControls = action.startsWith("cal_") || action === "save_servo_invert" || startsRoutine || legPose || idleSetting;
  const timer = setTimeout(() => {
    pending.delete(id);
    feedback(label + " · หมดเวลารอผลจากหุ่น", true);
    if (refreshControls) paint();
  }, 7000);
  pending.set(id, {timer, route, action, fields, label});
  if (refreshControls) paint();
  feedback(label + " · รอหุ่นตอบกลับ");
  client.publish(TOPIC + "/cmd/" + route, JSON.stringify(command), {
    qos: route === "motion" && !startsRoutine && !legPose && !idleSetting && action !== "cal_stand" &&
      action !== "cal_dance_support" ? 0 : 1,
    retain: false
  }, (error) => {
    if (error && pending.delete(id)) {
      clearTimeout(timer);
      feedback(label + " · " + error.message, true);
      if (refreshControls) paint();
    }
  });
}

function moveSelectedServos(preset) {
  if (ui.move.disabled || ui["servo-panel"].hidden) return;
  const angles = servos.map(({check, angle}) => check.checked ? (preset ?? angle.valueAsNumber) : null);
  if (angles.some((value, index) => value !== null &&
      !servoAngleAllowed(servos[index].angle, value))) return;
  const selected = servos.filter(({check}) => check.checked).map(({servo}) => servo);
  if (!selected.length) return;
  if (preset !== undefined) {
    for (const servo of selected) servos[servo - 1].angle.value = String(preset);
  }
  const label = "Servo " + selected.join(", ") + (preset === undefined ? "" : " → " + preset + "°");
  if (selected.length === 1) {
    const [servo] = selected;
    sendSingleServo(servos[servo - 1], angles[servo - 1], label);
  } else {
    const targets = angles.map((angle, index) => angle === null ? null : servoTarget(servos[index], angle));
    send("motion", "set_servos", {angles: targets, duration_ms: 650, hold: true}, label);
  }
}

function sendSingleServo(servo, angle, label) {
  send("motion", "set_servo", {servo: servo.servo, angle: servoTarget(servo, angle), duration_ms: 650, hold: true}, label);
}
ui["servo-form"].addEventListener("submit", (event) => {
  event.preventDefault();
  moveSelectedServos();
});
for (const [button, value] of servoPresets) {
  button.addEventListener("click", () => { if (!button.disabled) moveSelectedServos(value); });
}
ui.saveServoInvert.addEventListener("click", () => {
  if (!ui.saveServoInvert.disabled) {
    send("motion", "save_servo_invert", {mask: directionMask()}, "กลับทิศ Servo");
  }
});
for (const servo of servos) {
  const {check, invert, angle, shortcuts, legPoses} = servo;
  check.addEventListener("change", paint);
  invert.addEventListener("change", () => {
    directionsDirty = true;
    saveServoDirections();
    paint();
  });
  for (const button of shortcuts) {
    button.addEventListener("click", () => {
      const value = Number(button.value);
      if (button.disabled || tuning || ui["servo-panel"].hidden || !servoAngleAllowed(angle, value)) return;
      angle.value = String(value);
      sendSingleServo(servo, value, "Servo " + servo.servo + " → " + value + "°");
    });
  }
  for (const button of legPoses) {
    button.addEventListener("click", () => {
      if (button.disabled || tuning || ui["servo-panel"].hidden) return;
      const label = button.textContent + " · ขา" + legNames[servoLeg(servo.servo)];
      send("motion", "set_leg_pose", {servo: servo.servo, pose: button.dataset.legPose}, label);
    });
  }
}
for (const {button} of servoPoints) {
  button.addEventListener("click", () => {
    const servo = Number(button.dataset.servo);
    if (tuning && tuneServo !== servo) {
      tuneServo = servo;
      calibrationPulseEdited = false;
    }
    if (!tuning) servos[servo - 1].check.checked = !servos[servo - 1].check.checked;
    paint();
  });
}

for (const [button, mode] of [[ui.servoTestMode, false], [ui.servoTuneMode, true]]) {
  button.addEventListener("click", () => {
    tuning = mode;
    paint();
  });
}
ui.calibrationStart.addEventListener("click", () => {
  if (!ui.calibrationStart.disabled) send("motion", "cal_start", {servo: tuneServo}, "เริ่มจูน Servo " + tuneServo);
});
ui.calibrationStandAll.addEventListener("click", () => {
  if (!ui.calibrationStandAll.disabled) {
    calibrationPulseEdited = false;
    send("motion", "cal_stand", {}, "ตั้งท่ายืนเพื่อจูน");
  }
});
ui.calibrationRelease.addEventListener("click", () => {
  if (!ui.calibrationRelease.disabled) {
    calibrationPulseEdited = false;
    send("stop", "stop", {}, "ปล่อยทุกตัว");
  }
});
ui.saveDanceSupport.addEventListener("click", () => {
  if (!ui.saveDanceSupport.disabled && tuning && !ui["servo-panel"].hidden) {
    send("motion", "cal_dance_support", {servo: tuneServo}, "มุมตั้งฉากข้อโคนขวาหลัง");
  }
});
ui.calibrationSetPulse.addEventListener("input", () => {
  calibrationPulseEdited = true;
  ui.calibrationSliderValue.textContent = ui.calibrationSetPulse.value + " µs";
});
ui.calibrationDeadband.addEventListener("change", () => {
  const input = ui.calibrationDeadband;
  const value = input.valueAsNumber;
  const status = ui["calibration-deadband-status"];
  if (!servoAngleAllowed(input, value)) {
    input.value = String(calibrationDeadband);
    status.textContent = "ใส่จำนวนเต็ม 0–50 µs · ยังใช้ " + calibrationDeadband + " µs";
    return;
  }
  calibrationDeadband = value;
  let saved = false;
  try {
    localStorage.setItem(CALIBRATION_DEADBAND_KEY, String(value));
    saved = localStorage.getItem(CALIBRATION_DEADBAND_KEY) === String(value);
  } catch {
    // Keep the new value available while the page stays open.
  }
  status.textContent = saved ? "บันทึกในเบราว์เซอร์แล้ว · " + value + " µs"
                             : "ใช้ " + value + " µs ในหน้านี้ · บันทึกในเบราว์เซอร์ไม่สำเร็จ";
});
function sendCalibrationPulse(applyDeadband = false) {
  const input = ui.calibrationSetPulse;
  const pulse = input.valueAsNumber;
  if (!tuning || ui["servo-panel"].hidden || input.disabled || !servoAngleAllowed(input, pulse)) return;
  const currentPulse = currentCalibrationPulse();
  const target = currentPulse && (robot.calibration_target_pulse || currentPulse);
  if (applyDeadband && calibrationDeadband > 0 && target && Math.abs(pulse - target) <= calibrationDeadband) {
    feedback("Servo " + tuneServo + " ยังใช้เป้าหมาย " + target + " µs · กดส่งค่าพัลส์เพื่อส่ง " + pulse + " µs");
    return;
  }
  send("motion", "cal_set", {servo: tuneServo, pulse}, "Servo " + tuneServo + " → " + pulse + " µs");
}
ui.calibrationSetPulse.addEventListener("change", () => sendCalibrationPulse(true));
ui.calibrationSetForm.addEventListener("submit", (event) => {
  event.preventDefault();
  sendCalibrationPulse();
});
for (const [button, step] of [[ui.calibrationMinus, -5], [ui.calibrationPlus, 5]]) {
  button.addEventListener("click", () => {
    if (!button.disabled) send("motion", "cal_jog", {servo: tuneServo, step}, "ขยับ Servo " + tuneServo);
  });
}
for (const button of captures) {
  button.addEventListener("click", () => {
    const pulse = currentCalibrationPulse();
    if (button.disabled || !pulse) return;
    const values = [...calibrationValues()];
    values[Number(button.dataset.capture)] = pulse;
    calibrationDrafts.set(tuneServo, values);
    paint();
  });
}
ui.calibrationSave.addEventListener("click", () => {
  if (!ui.calibrationSave.disabled) {
    send("motion", "cal_save", {servo: tuneServo, values: calibrationValues()}, "ค่าจูน Servo " + tuneServo);
  }
});

const scene = ui["robot-scene"];
const robotArt = ui["robot-art"];
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
scene.addEventListener("pointermove", (event) => {
  if (event.pointerType !== "mouse" || reducedMotion.matches) return;
  const bounds = scene.getBoundingClientRect();
  const x = (event.clientX - bounds.left) / bounds.width * 2 - 1;
  const y = (event.clientY - bounds.top) / bounds.height * 2 - 1;
  robotArt.style.setProperty("--robot-x", x * 15 + "px");
  robotArt.style.setProperty("--robot-y", y * 9 + "px");
  robotArt.style.setProperty("--robot-turn", x * 7 + "deg");
});
scene.addEventListener("pointerleave", () => {
  for (const property of ["--robot-x", "--robot-y", "--robot-turn"]) robotArt.style.removeProperty(property);
});
ui.motionTrial.addEventListener("change", paint);
for (const [button, action] of [...bodyPostures, ...showMotions]) {
  button.addEventListener("click", () => {
    if (button.disabled || ui["motion-panel"].hidden) return;
    send("motion", action, {hold: true}, motions[action]);
  });
}
ui.dance.addEventListener("click", () => {
  if (ui.dance.disabled || ui["motion-panel"].hidden) return;
  const trial = robot.motion_trial_available === true && ui.motionTrial.checked;
  send("motion", "dance", {trial, hold: true}, trial ? "ทดลองเต้น" : "เต้น");
});
window.addEventListener("hashchange", changeView);
changeView();
ui.stop.addEventListener("click", () => send("stop", "stop", {}, "STOP"));
ui.idleRelease.addEventListener("change", () => {
  idleReleaseDraft = ui.idleRelease.checked;
  paint();
});
ui.lyingReleaseSeconds.addEventListener("input", () => {
  lyingReleaseDraft = ui.lyingReleaseSeconds.value;
  paint();
});
ui.idleReleaseForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!ui.saveIdleRelease.disabled) {
    const fields = {enabled: ui.idleRelease.checked};
    if (!ui.lyingReleaseSeconds.disabled) fields.lying_seconds = ui.lyingReleaseSeconds.valueAsNumber;
    send("motion", "save_idle_release", fields, "ปล่อย Servo อัตโนมัติ");
  }
});
ui.alarm.addEventListener("input", () => { alarmDirty = true; });
ui.alarm.addEventListener("submit", (event) => {
  event.preventDefault();
  const [hour, minute] = ui.alarmTime.value.split(":").map(Number);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return;
  send("alarm", "set_alarm", {hour, minute, enabled: ui.alarmEnabled.checked}, "บันทึกเวลาปลุก");
});
ui.eyes.addEventListener("change", () => { eyesDirty = true; });
ui.applyEyes.addEventListener("click", () =>
  send("eyes", "set_eyes", {style: Number(ui.eyes.value)}, "เปลี่ยนแบบตา")
);
setInterval(paint, 500);
paint();
