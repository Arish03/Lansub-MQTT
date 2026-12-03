"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Sidebar } from "@/components/layout/Sidebar";
import { Topbar } from "@/components/layout/Topbar";
import { api } from "@/lib/api";
import { wsClient } from "@/lib/ws-client";
import { useAppStore, topicMatches } from "@/lib/store";
import {
  Plug,
  Server,
  Cpu,
  Copy,
  Check,
  Download,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Radio,
  Zap,
  Plus,
  ArrowRight,
  Wifi,
} from "lucide-react";

interface BrokerItem {
  id: string;
  name: string;
  host: string;
  port: number;
  status?: string;
}

interface TopicItem {
  id: string;
  broker_id: string;
  pattern: string;
  label?: string;
}

export default function ConnectPage() {
  const [brokers, setBrokers] = useState<BrokerItem[]>([]);
  const [topics, setTopics] = useState<TopicItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Step 1: Broker Selection & External Network Settings
  const [selectedBrokerId, setSelectedBrokerId] = useState("");
  const [externalHost, setExternalHost] = useState("192.168.1.100");
  const [externalPort, setExternalPort] = useState<number>(7003);
  const [creatingBroker, setCreatingBroker] = useState(false);

  // Step 2: ESP32 Profile & Capabilities
  const [deviceId, setDeviceId] = useState("ESP32-01");
  const [wifiSsid, setWifiSsid] = useState("YOUR_WIFI_NAME");
  const [wifiPassword, setWifiPassword] = useState("YOUR_WIFI_PASSWORD");
  const [useScopedTopics, setUseScopedTopics] = useState(false);

  const [enableTempHumid, setEnableTempHumid] = useState(true);
  const [enableLed, setEnableLed] = useState(true);
  const [enableMotor, setEnableMotor] = useState(true);
  const [enableButton, setEnableButton] = useState(false);

  const [provisioning, setProvisioning] = useState(false);
  const [provisionMsg, setProvisionMsg] = useState<{ text: string; error?: boolean } | null>(null);

  // Step 3: Code & Live Verifier
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [testingLed, setTestingLed] = useState(false);
  const [ledTestState, setLedTestState] = useState(false);
  const [testCmdMsg, setTestCmdMsg] = useState<{ text: string; error?: boolean } | null>(null);

  const brokerStatuses = useAppStore((s: any) => s.brokerStatuses || {});
  const topicData = useAppStore((s: any) => s.topicData || {});
  const wsConnected = useAppStore((s: any) => s.wsConnected);

  const selectedBroker = useMemo(
    () => brokers.find((b) => b.id === selectedBrokerId) || null,
    [brokers, selectedBrokerId]
  );

  // Compute active topic names based on namespace toggle
  const topicNames = useMemo(() => {
    const cleanId = (deviceId || "ESP32-01").trim().replace(/\s+/g, "_");
    const prefix = useScopedTopics ? `devices/${cleanId}` : "sensor";
    const ctrlPrefix = useScopedTopics ? `devices/${cleanId}/control` : "control";

    return {
      temperature: `${prefix}/temperature`,
      humidity: `${prefix}/humidity`,
      button: `${prefix}/button`,
      led: `${ctrlPrefix}/led`,
      motor: `${ctrlPrefix}/motor`,
      ack: `${ctrlPrefix}/ack`,
    };
  }, [deviceId, useScopedTopics]);

  const loadData = async () => {
    try {
      const [brokersRes, topicsRes] = await Promise.all([
        api.getBrokers(),
        api.getTopics(),
      ]);
      setBrokers(brokersRes || []);
      setTopics(topicsRes || []);

      if (brokersRes && brokersRes.length > 0 && !selectedBrokerId) {
        setSelectedBrokerId(brokersRes[0].id);
      }
    } catch (err) {
      console.error("Failed to load connect data:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    wsClient.connect();
  }, []);

  // Auto-suggest external host/port when broker changes
  useEffect(() => {
    if (!selectedBroker) return;
    if (selectedBroker.host === "mosquitto" || selectedBroker.host === "localhost" || selectedBroker.host === "127.0.0.1") {
      if (typeof window !== "undefined") {
        const hostName = window.location.hostname;
        setExternalHost(
          hostName === "localhost" || hostName === "127.0.0.1"
            ? "192.168.1.100"
            : hostName
        );
      }
      setExternalPort(7003);
    } else {
      setExternalHost(selectedBroker.host);
      setExternalPort(selectedBroker.port || 1883);
    }
  }, [selectedBroker]);

  // Subscribe WebSocket to live topics for verification
  useEffect(() => {
    const subs: string[] = [];
    if (enableTempHumid) {
      subs.push(topicNames.temperature, topicNames.humidity);
    }
    if (enableButton) subs.push(topicNames.button);
    if (enableLed || enableMotor) subs.push(topicNames.ack);
    if (subs.length > 0) {
      wsClient.subscribe(subs);
    }
  }, [topicNames, enableTempHumid, enableButton, enableLed, enableMotor]);

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const handleQuickCreateBroker = async () => {
    setCreatingBroker(true);
    try {
      const created = await api.createBroker({
        name: "Local Mosquitto",
        host: "mosquitto",
        port: 1883,
        tls: false,
      });
      await loadData();
      if (created?.id) {
        setSelectedBrokerId(created.id);
      }
    } catch (err: any) {
      alert(err.message || "Failed to create default broker");
    } finally {
      setCreatingBroker(false);
    }
  };

  const desiredTopics = useMemo(() => {
    const list: Array<{
      pattern: string;
      label: string;
      payload_format: string;
      value_path: string;
      unit: string;
    }> = [];

    if (enableTempHumid) {
      list.push({
        pattern: topicNames.temperature,
        label: `${deviceId} Temperature`,
        payload_format: "json",
        value_path: "value",
        unit: "°C",
      });
      list.push({
        pattern: topicNames.humidity,
        label: `${deviceId} Humidity`,
        payload_format: "json",
        value_path: "value",
        unit: "%",
      });
    }
    if (enableButton) {
      list.push({
        pattern: topicNames.button,
        label: `${deviceId} Button`,
        payload_format: "json",
        value_path: "event",
        unit: "",
      });
    }
    return list;
  }, [enableTempHumid, enableButton, topicNames, deviceId]);

  const handleProvisionTopics = async () => {
    if (!selectedBrokerId) return;
    setProvisioning(true);
    setProvisionMsg(null);

    try {
      const existingPatterns = new Set(
        topics.filter((t) => t.broker_id === selectedBrokerId).map((t) => t.pattern)
      );

      let createdCount = 0;
      for (const item of desiredTopics) {
        if (!existingPatterns.has(item.pattern)) {
          await api.createTopic({
            broker_id: selectedBrokerId,
            pattern: item.pattern,
            label: item.label,
            qos: 0,
            payload_format: item.payload_format,
            value_path: item.value_path || null,
            unit: item.unit || null,
            retain_days: 7,
          });
          createdCount++;
        }
      }

      await loadData();
      if (createdCount === 0) {
        setProvisionMsg({ text: "All selected topics are already registered on this broker." });
      } else {
        setProvisionMsg({ text: `Registered ${createdCount} new topic(s) on Broker!` });
      }
    } catch (err: any) {
      setProvisionMsg({ text: err.message || "Failed to register topics", error: true });
    } finally {
      setProvisioning(false);
    }
  };

  // Generate Arduino .ino sketch dynamically
  const arduinoCode = useMemo(() => {
    const brokerUuid = selectedBroker?.id || "NO_BROKER_SELECTED";
    const brokerName = selectedBroker?.name || "Lansub Broker";

    return `// =====================================================================
//  Lansub MQTT — ESP32 Auto-Generated Firmware
//  Broker Name : ${brokerName}
//  Broker ID   : ${brokerUuid}
//  Device ID   : ${deviceId || "ESP32-01"}
// =====================================================================

#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>

// 1. Wi-Fi & MQTT Broker Connection
const char* WIFI_SSID     = "${wifiSsid}";
const char* WIFI_PASSWORD = "${wifiPassword}";
const char* MQTT_SERVER   = "${externalHost}";
const int   MQTT_PORT     = ${externalPort};
const char* DEVICE_ID     = "${deviceId || "ESP32-01"}";
const char* BROKER_ID     = "${brokerUuid}";

// 2. Topics
${enableTempHumid ? `const char* TOPIC_TEMP   = "${topicNames.temperature}";\nconst char* TOPIC_HUMID  = "${topicNames.humidity}";` : ""}${enableButton ? `\nconst char* TOPIC_BUTTON = "${topicNames.button}";` : ""}${enableLed ? `\nconst char* TOPIC_LED    = "${topicNames.led}";` : ""}${enableMotor ? `\nconst char* TOPIC_MOTOR  = "${topicNames.motor}";` : ""}
const char* TOPIC_ACK    = "${topicNames.ack}";

// 3. GPIO Pins
${enableLed ? "const int LED_PIN    = 2;   // Onboard LED (or external LED on GPIO 27)" : ""}
${enableMotor ? "const int MOTOR_PIN  = 26;  // Relay / Motor control pin" : ""}
${enableButton ? "const int BUTTON_PIN = 4;   // Push button (pull-down)" : ""}

WiFiClient espClient;
PubSubClient mqtt(espClient);
unsigned long lastMsg = 0;

void mqttCallback(char* topic, byte* payload, unsigned int length) {
  String msg = "";
  for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];
  msg.trim();
  String t = String(topic);
${enableLed ? `
  if (t == TOPIC_LED) {
    bool on = msg.equalsIgnoreCase("ON") || msg == "1";
    digitalWrite(LED_PIN, on ? HIGH : LOW);
    mqtt.publish(TOPIC_ACK, on ? "{\\"led\\":\\"ON\\"}" : "{\\"led\\":\\"OFF\\"}");
  }` : ""}${enableMotor ? `
  if (t == TOPIC_MOTOR) {
    bool on = msg.equalsIgnoreCase("ON") || msg == "1";
    digitalWrite(MOTOR_PIN, on ? HIGH : LOW);
    mqtt.publish(TOPIC_ACK, on ? "{\\"motor\\":\\"ON\\"}" : "{\\"motor\\":\\"OFF\\"}");
  }` : ""}
}

void reconnect() {
  while (!mqtt.connected()) {
    String clientId = String(DEVICE_ID) + "_" + String(random(0xffff), HEX);
    if (mqtt.connect(clientId.c_str())) {
      Serial.println("Connected to Lansub MQTT Broker!");
${enableLed ? "      mqtt.subscribe(TOPIC_LED);" : ""}
${enableMotor ? "      mqtt.subscribe(TOPIC_MOTOR);" : ""}
    } else {
      delay(3000);
    }
  }
}

void setup() {
  Serial.begin(115200);
${enableLed ? "  pinMode(LED_PIN, OUTPUT); digitalWrite(LED_PIN, LOW);" : ""}
${enableMotor ? "  pinMode(MOTOR_PIN, OUTPUT); digitalWrite(MOTOR_PIN, LOW);" : ""}
${enableButton ? "  pinMode(BUTTON_PIN, INPUT);" : ""}

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) delay(500);

  mqtt.setServer(MQTT_SERVER, MQTT_PORT);
  mqtt.setCallback(mqttCallback);
}

void loop() {
  if (!mqtt.connected()) reconnect();
  mqtt.loop();

  if (millis() - lastMsg > 3000) {
    lastMsg = millis();
${enableTempHumid ? `    float temp = 24.5 + random(-15, 15) * 0.1;  // Replace with dht.readTemperature()
    float humid = 52.0 + random(-20, 20) * 0.1; // Replace with dht.readHumidity()

    StaticJsonDocument<192> doc;
    doc["value"]     = round(temp * 10) / 10.0;
    doc["unit"]      = "°C";
    doc["device_id"] = DEVICE_ID;
    doc["broker_id"] = BROKER_ID;
    char buf[192];
    serializeJson(doc, buf);
    mqtt.publish(TOPIC_TEMP, buf);

    StaticJsonDocument<160> hDoc;
    hDoc["value"]     = round(humid * 10) / 10.0;
    hDoc["unit"]      = "%";
    hDoc["device_id"] = DEVICE_ID;
    char hBuf[160];
    serializeJson(hDoc, hBuf);
    mqtt.publish(TOPIC_HUMID, hBuf);` : ""}
  }
}`;
  }, [
    selectedBroker,
    deviceId,
    wifiSsid,
    wifiPassword,
    externalHost,
    externalPort,
    topicNames,
    enableTempHumid,
    enableLed,
    enableMotor,
    enableButton,
  ]);

  const handleDownloadIno = () => {
    const blob = new Blob([arduinoCode], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(deviceId || "esp32").toLowerCase().replace(/[^a-z0-9_-]/g, "_")}_lansub.ino`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleTestLed = async () => {
    if (!selectedBrokerId) return;
    setTestingLed(true);
    setTestCmdMsg(null);
    const next = !ledTestState;
    const payload = next ? "ON" : "OFF";
    try {
      await api.publish({
        broker_id: selectedBrokerId,
        topic: topicNames.led,
        payload,
        qos: 0,
        retain: false,
      });
      setLedTestState(next);
      setTestCmdMsg({ text: `Sent ${payload} to ${topicNames.led}` });
    } catch (err: any) {
      setTestCmdMsg({ text: err.message || "Failed to send command", error: true });
    } finally {
      setTestingLed(false);
    }
  };

  // Find latest live packet matching any of the ESP32 telemetry topics
  const liveTelemetry = useMemo(() => {
    const candidates = [topicNames.temperature, topicNames.humidity, topicNames.button, topicNames.ack];
    for (const pattern of candidates) {
      if (topicData[pattern]) {
        return { topic: pattern, ...topicData[pattern] };
      }
      for (const k of Object.keys(topicData)) {
        if (topicMatches(pattern, k)) {
          return { topic: k, ...topicData[k] };
        }
      }
    }
    return null;
  }, [topicData, topicNames]);

  const activeStatus = selectedBroker
    ? brokerStatuses[selectedBroker.id] || selectedBroker.status || "disconnected"
    : "disconnected";

  return (
    <div className="min-h-screen bg-slate-50 flex">
      <Sidebar />
      <div className="flex-1 ml-64">
        <Topbar />
        <main className="p-8 mt-16 max-w-6xl space-y-6">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 text-xs font-semibold mb-2">
                <Plug className="w-3.5 h-3.5" />
                Hardware Onboarding
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                Connect ESP32 to Broker
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                Select a Broker ID, auto-provision your ESP32 topics, and download ready-to-flash firmware.
              </p>
            </div>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 transition-colors shadow-sm"
            >
              Go to Dashboard
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          {loading ? (
            <div className="flex justify-center p-16">
              <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
            </div>
          ) : brokers.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center shadow-sm">
              <Server className="w-12 h-12 text-blue-500 mx-auto mb-3" />
              <h2 className="text-lg font-semibold text-slate-900">No MQTT Broker Configured Yet</h2>
              <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
                Your ESP32 connects through an MQTT Broker. Create the built-in Local Mosquitto broker in one click to get your Broker ID.
              </p>
              <button
                onClick={handleQuickCreateBroker}
                disabled={creatingBroker}
                className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 transition-colors shadow-sm disabled:opacity-50"
              >
                {creatingBroker ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                Create Local Mosquitto Broker
              </button>
            </div>
          ) : (
            <>
              {/* STEP 1: Broker ID & Network Endpoint */}
              <section className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <span className="w-7 h-7 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center">
                      1
                    </span>
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">
                        Select Broker &amp; Connection Identity
                      </h2>
                      <p className="text-xs text-slate-500">
                        Your ESP32 uses the Host/IP &amp; Port to connect over Wi-Fi, while Lansub binds topics to this Broker ID.
                      </p>
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${
                      activeStatus === "connected"
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-amber-50 text-amber-700"
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        activeStatus === "connected" ? "bg-emerald-500" : "bg-amber-500"
                      }`}
                    />
                    {activeStatus}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      Target Broker
                    </label>
                    <select
                      value={selectedBrokerId}
                      onChange={(e) => setSelectedBrokerId(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    >
                      {brokers.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.host}:{b.port})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      ESP32 Target Host / IP
                    </label>
                    <input
                      type="text"
                      value={externalHost}
                      onChange={(e) => setExternalHost(e.target.value)}
                      placeholder="192.168.1.100"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      External MQTT Port
                    </label>
                    <input
                      type="number"
                      value={externalPort}
                      onChange={(e) => setExternalPort(Number(e.target.value))}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                </div>

                {selectedBroker && (
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-500 uppercase tracking-wider">
                        Broker ID:
                      </span>
                      <code className="font-mono text-slate-800 bg-white px-2 py-1 rounded border border-slate-200">
                        {selectedBroker.id}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy("brokerId", selectedBroker.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 transition-colors"
                    >
                      {copiedKey === "brokerId" ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy Broker ID
                        </>
                      )}
                    </button>
                  </div>
                )}
              </section>

              {/* STEP 2: ESP32 Profile & Topic Provisioning */}
              <section className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
                <div className="flex items-center gap-3">
                  <span className="w-7 h-7 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center">
                    2
                  </span>
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Configure ESP32 &amp; Register Topics
                    </h2>
                    <p className="text-xs text-slate-500">
                      Choose your ESP32 modules and subscribe the broker to their MQTT topics in one click.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      ESP32 Device ID
                    </label>
                    <input
                      type="text"
                      value={deviceId}
                      onChange={(e) => setDeviceId(e.target.value)}
                      placeholder="ESP32-01"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      Wi-Fi SSID (for code snippet)
                    </label>
                    <input
                      type="text"
                      value={wifiSsid}
                      onChange={(e) => setWifiSsid(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      Wi-Fi Password (for code snippet)
                    </label>
                    <input
                      type="text"
                      value={wifiPassword}
                      onChange={(e) => setWifiPassword(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                </div>

                {/* Module Checkboxes */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 hover:border-blue-300 cursor-pointer bg-slate-50/50">
                    <input
                      type="checkbox"
                      checked={enableTempHumid}
                      onChange={(e) => setEnableTempHumid(e.target.checked)}
                      className="mt-0.5 rounded text-blue-600"
                    />
                    <div className="text-xs">
                      <span className="font-semibold text-slate-800 block">Temp &amp; Humidity</span>
                      <span className="text-slate-500 font-mono">{topicNames.temperature}</span>
                    </div>
                  </label>

                  <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 hover:border-blue-300 cursor-pointer bg-slate-50/50">
                    <input
                      type="checkbox"
                      checked={enableLed}
                      onChange={(e) => setEnableLed(e.target.checked)}
                      className="mt-0.5 rounded text-blue-600"
                    />
                    <div className="text-xs">
                      <span className="font-semibold text-slate-800 block">LED Control</span>
                      <span className="text-slate-500 font-mono">{topicNames.led}</span>
                    </div>
                  </label>

                  <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 hover:border-blue-300 cursor-pointer bg-slate-50/50">
                    <input
                      type="checkbox"
                      checked={enableMotor}
                      onChange={(e) => setEnableMotor(e.target.checked)}
                      className="mt-0.5 rounded text-blue-600"
                    />
                    <div className="text-xs">
                      <span className="font-semibold text-slate-800 block">Motor / Relay</span>
                      <span className="text-slate-500 font-mono">{topicNames.motor}</span>
                    </div>
                  </label>

                  <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 hover:border-blue-300 cursor-pointer bg-slate-50/50">
                    <input
                      type="checkbox"
                      checked={enableButton}
                      onChange={(e) => setEnableButton(e.target.checked)}
                      className="mt-0.5 rounded text-blue-600"
                    />
                    <div className="text-xs">
                      <span className="font-semibold text-slate-800 block">Push Button</span>
                      <span className="text-slate-500 font-mono">{topicNames.button}</span>
                    </div>
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useScopedTopics}
                      onChange={(e) => setUseScopedTopics(e.target.checked)}
                      className="rounded text-blue-600"
                    />
                    <span>
                      Scope topics to this Device ID (e.g. <code className="font-mono bg-slate-100 px-1 rounded">devices/{deviceId || "ESP32-01"}/...</code>)
                    </span>
                  </label>

                  <div className="flex items-center gap-3">
                    {provisionMsg && (
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                          provisionMsg.error ? "text-rose-600" : "text-emerald-600"
                        }`}
                      >
                        {provisionMsg.error ? (
                          <AlertCircle className="w-4 h-4" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4" />
                        )}
                        {provisionMsg.text}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={handleProvisionTopics}
                      disabled={provisioning || desiredTopics.length === 0}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 transition-colors shadow-sm disabled:opacity-50"
                    >
                      {provisioning ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Cpu className="w-4 h-4" />
                      )}
                      Register Topics on Broker
                    </button>
                  </div>
                </div>
              </section>

              {/* STEP 3: Firmware Code + Live Connection Verifier */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Firmware Code Panel */}
                <section className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="w-7 h-7 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center">
                        3
                      </span>
                      <div>
                        <h2 className="text-base font-semibold text-slate-900">
                          Ready-to-Flash ESP32 Firmware
                        </h2>
                        <p className="text-xs text-slate-500">
                          Paste into Arduino IDE (requires <code className="font-mono">PubSubClient</code> &amp; <code className="font-mono">ArduinoJson</code>) and upload.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopy("code", arduinoCode)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors"
                      >
                        {copiedKey === "code" ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Copy Code
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadIno}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download .ino
                      </button>
                    </div>
                  </div>

                  <pre className="bg-slate-950 text-slate-100 text-xs font-mono p-4 rounded-xl overflow-x-auto max-h-[420px] leading-relaxed">
                    <code>{arduinoCode}</code>
                  </pre>
                </section>

                {/* Live Verification Panel */}
                <section className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm flex flex-col justify-between space-y-5">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                        <Radio className="w-4 h-4 text-blue-600" />
                        Live Handshake
                      </h2>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                          wsConnected
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {wsConnected ? "Stream Ready" : "Connecting..."}
                      </span>
                    </div>

                    {liveTelemetry ? (
                      <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
                        <div className="flex items-center gap-2 text-emerald-700 font-semibold text-sm">
                          <CheckCircle2 className="w-4 h-4" />
                          ESP32 Data Received!
                        </div>
                        <div className="text-xs text-emerald-800 space-y-1">
                          <div>
                            <span className="font-semibold">Topic:</span>{" "}
                            <code className="font-mono">{liveTelemetry.topic}</code>
                          </div>
                          <div>
                            <span className="font-semibold">Value:</span>{" "}
                            <span className="font-mono font-bold">
                              {liveTelemetry.latestValue ?? "--"}
                            </span>
                          </div>
                          <div className="text-[11px] text-emerald-600">
                            Last packet: {new Date(liveTelemetry.latestTs).toLocaleTimeString()}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                        <div className="flex items-center gap-2 text-slate-700 font-semibold text-sm">
                          <Wifi className="w-4 h-4 text-slate-400 animate-pulse" />
                          Waiting for ESP32...
                        </div>
                        <p className="text-xs text-slate-500 leading-relaxed">
                          Flash the firmware on the left and power on your ESP32. As soon as it publishes to{" "}
                          <code className="font-mono text-slate-700">{topicNames.temperature}</code>, live data will appear here automatically.
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Quick Bi-Directional LED Test */}
                  {enableLed && (
                    <div className="pt-4 border-t border-slate-100 space-y-3">
                      <div>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                          Test Bi-Directional Control
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Send an MQTT command to <code className="font-mono">{topicNames.led}</code>
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={handleTestLed}
                        disabled={testingLed || !selectedBrokerId}
                        className={`w-full py-2.5 px-4 rounded-xl text-sm font-semibold text-white transition-colors shadow-sm flex items-center justify-center gap-2 disabled:opacity-50 ${
                          ledTestState
                            ? "bg-amber-600 hover:bg-amber-700"
                            : "bg-blue-600 hover:bg-blue-700"
                        }`}
                      >
                        {testingLed ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Zap className="w-4 h-4" />
                        )}
                        {ledTestState ? "Turn ESP32 LED OFF" : "Turn ESP32 LED ON"}
                      </button>

                      {testCmdMsg && (
                        <p
                          className={`text-xs font-medium text-center ${
                            testCmdMsg.error ? "text-rose-600" : "text-emerald-600"
                          }`}
                        >
                          {testCmdMsg.text}
                        </p>
                      )}
                    </div>
                  )}
                </section>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
