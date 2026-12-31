import React, { useEffect, useRef, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";

type Sensors = {
  accelerometer?: { x: number; y: number; z: number };
  shakeCount?: number;
  location?: { lat?: number; lon?: number; city?: string };
  battery?: { level?: number; charging?: boolean };
  network?: { mode?: "wifi" | "5g" | "offline" };
  lastPush?: { title?: string; body?: string; at?: number } | null;
};

type Workout = {
  id: number;
  name: string;
  steps: number;
  duration: number;
  distance_km?: number;
  city?: string;
  created_at?: string;
};

const WORKOUTS_URL = "/api/db/workouts";
const METRES_PER_STEP = 0.762;
const STEP_THRESHOLD_G = 0.25;
const STEPS_PER_SHAKE = 20;
const STEPS_PER_TAP = 100;

function clock(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

function kilometres(steps: number): number {
  return (steps * METRES_PER_STEP) / 1000;
}

function pace(seconds: number, km: number): string {
  if (seconds === 0 || km < 0.01) return "–";
  const perKm = Math.round(seconds / km);
  return `${Math.floor(perKm / 60)}:${String(perKm % 60).padStart(2, "0")}`;
}

function grouped(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

function networkLabel(mode: string | undefined): string {
  if (mode === "offline") return "Offline";
  if (mode === "5g") return "5G";
  return "Wi-Fi";
}

function deviceLine(sensors: Sensors): string {
  const parts = [sensors.location?.city ?? "Locating", networkLabel(sensors.network?.mode)];
  const level = sensors.battery?.level;
  if (typeof level === "number") {
    const percent = `${Math.round(level * 100)}%`;
    parts.push(sensors.battery?.charging ? `${percent}, charging` : percent);
  }
  return parts.join(" · ");
}

export default function App(props: { sensors?: Sensors }) {
  const sensors = props.sensors ?? {};
  const { x = 0, y = 0, z = -1 } = sensors.accelerometer ?? {};
  const force = Math.sqrt(x * x + y * y + z * z);
  const shakeCount = sensors.shakeCount ?? 0;
  const pushAt = sensors.lastPush?.at ?? 0;

  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [steps, setSteps] = useState(0);
  const [name, setName] = useState("");
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const [dismissedPush, setDismissedPush] = useState(0);
  const seenShakes = useRef(shakeCount);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setElapsed((seconds) => seconds + 1), 1000);
    return () => clearInterval(timer);
  }, [running]);

  useEffect(() => {
    if (running && Math.abs(force - 1) > STEP_THRESHOLD_G) {
      setSteps((count) => count + 1);
    }
  }, [x, y, z]);

  useEffect(() => {
    const fresh = shakeCount - seenShakes.current;
    seenShakes.current = shakeCount;
    if (fresh > 0) setSteps((count) => count + fresh * STEPS_PER_SHAKE);
  }, [shakeCount]);

  async function loadWorkouts() {
    try {
      const response = await fetch(WORKOUTS_URL);
      const result = await response.json();
      if (!result.ok) throw new Error(result.error);
      const rows: Workout[] = result.rows ?? [];
      setWorkouts([...rows].sort((a, b) => b.id - a.id));
      setProblem("");
    } catch {
      setProblem("Couldn’t load your workouts. Try again.");
    }
  }

  useEffect(() => {
    loadWorkouts();
  }, []);

  const distance = kilometres(steps);
  const hasProgress = steps > 0 || elapsed > 0;

  async function saveWorkout() {
    if (!hasProgress || saving) return;
    setSaving(true);
    try {
      const response = await fetch(WORKOUTS_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim() || "Workout",
          steps,
          duration: elapsed,
          distance_km: Number(distance.toFixed(2)),
          city: sensors.location?.city ?? "",
        }),
      });
      const result = await response.json();
      if (!result.ok) throw new Error(result.error);
      setRunning(false);
      setElapsed(0);
      setSteps(0);
      setName("");
      await loadWorkouts();
    } catch {
      setProblem("Couldn’t save this workout. Your progress is still here.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteWorkout(id: number) {
    try {
      const response = await fetch(`${WORKOUTS_URL}/${id}`, { method: "DELETE" });
      const result = await response.json();
      if (!result.ok) throw new Error(result.error);
      setWorkouts((rows) => rows.filter((row) => row.id !== id));
      setProblem("");
    } catch {
      setProblem("Couldn’t delete that workout. Try again.");
    }
  }

  function reset() {
    setRunning(false);
    setElapsed(0);
    setSteps(0);
  }

  const push = sensors.lastPush && pushAt !== dismissedPush ? sensors.lastPush : null;
  const motion = Math.min(Math.abs(force - 1) / 1.5, 1);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Text style={styles.title}>Stride</Text>
      <Text style={styles.device}>{deviceLine(sensors)}</Text>

      {push ? (
        <View style={styles.push}>
          <View style={styles.pushText}>
            <Text style={styles.pushTitle}>{push.title ?? "Notification"}</Text>
            {push.body ? <Text style={styles.pushBody}>{push.body}</Text> : null}
          </View>
          <TouchableOpacity
            style={styles.textButton}
            onPress={() => setDismissedPush(pushAt)}
            accessibilityRole="button"
            accessibilityLabel="Dismiss notification"
          >
            <Text style={styles.textButtonLabel}>Dismiss</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.timer}>{clock(elapsed)}</Text>
        <Text style={styles.timerCaption}>
          {running ? "Workout in progress" : elapsed > 0 ? "Paused" : "Ready when you are"}
        </Text>

        <View style={styles.metrics}>
          <View style={styles.metric}>
            <Text style={styles.metricValue}>{grouped(steps)}</Text>
            <Text style={styles.metricLabel}>Steps</Text>
          </View>
          <View style={styles.metricDivider} />
          <View style={styles.metric}>
            <Text style={styles.metricValue}>{distance.toFixed(2)}</Text>
            <Text style={styles.metricLabel}>Kilometres</Text>
          </View>
          <View style={styles.metricDivider} />
          <View style={styles.metric}>
            <Text style={styles.metricValue}>{pace(elapsed, distance)}</Text>
            <Text style={styles.metricLabel}>Min per km</Text>
          </View>
        </View>

        <View style={styles.motionRow}>
          <Text style={styles.motionLabel}>Motion</Text>
          <View style={styles.motionTrack}>
            <View style={[styles.motionFill, { width: `${Math.round(motion * 100)}%` }]} />
          </View>
          <Text style={styles.motionValue}>{force.toFixed(2)} g</Text>
        </View>

        <View style={styles.actions}>
          <TouchableOpacity
            style={[styles.primary, running && styles.primaryPaused]}
            onPress={() => setRunning(!running)}
            accessibilityRole="button"
          >
            <Text style={[styles.primaryLabel, running && styles.primaryPausedLabel]}>
              {running ? "Pause" : elapsed > 0 ? "Resume" : "Start"}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondary}
            onPress={() => setSteps(steps + STEPS_PER_TAP)}
            accessibilityRole="button"
          >
            <Text style={styles.secondaryLabel}>Add {STEPS_PER_TAP} steps</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.hint}>
          Steps count from device motion while a workout runs. Shake to add {STEPS_PER_SHAKE}.
        </Text>
      </View>

      <View style={styles.card}>
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          placeholder="Workout name"
          placeholderTextColor="#8E8E93"
          accessibilityLabel="Workout name"
          returnKeyType="done"
        />
        <TouchableOpacity
          style={[styles.save, (!hasProgress || saving) && styles.disabled]}
          onPress={saveWorkout}
          disabled={!hasProgress || saving}
          accessibilityRole="button"
        >
          <Text style={styles.saveLabel}>{saving ? "Saving…" : "Save Workout to SQLite"}</Text>
        </TouchableOpacity>
        {hasProgress ? (
          <TouchableOpacity style={styles.textButton} onPress={reset} accessibilityRole="button">
            <Text style={styles.resetLabel}>Reset without saving</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {problem ? <Text style={styles.problem}>{problem}</Text> : null}

      <Text style={styles.sectionTitle}>History</Text>
      {workouts.length === 0 ? (
        <Text style={styles.empty}>Saved workouts appear here.</Text>
      ) : (
        <View style={styles.list}>
          {workouts.map((workout, index) => (
            <View key={workout.id} style={[styles.row, index > 0 && styles.rowBorder]}>
              <View style={styles.rowText}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {workout.name}
                </Text>
                <Text style={styles.rowDetail} numberOfLines={1}>
                  {grouped(workout.steps)} steps · {kilometres(workout.steps).toFixed(2)} km ·{" "}
                  {clock(workout.duration)}
                  {workout.city ? ` · ${workout.city}` : ""}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.textButton}
                onPress={() => deleteWorkout(workout.id)}
                accessibilityRole="button"
                accessibilityLabel={`Delete ${workout.name}`}
              >
                <Text style={styles.deleteLabel}>Delete</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const INK = "#1C1C1E";
const SECONDARY = "#6C6C70";
const TINT = "#17803D";
const SEPARATOR = "#D1D1D6";

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#F2F2F7" },
  content: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 40 },

  title: { fontSize: 34, fontWeight: "700", color: INK, marginHorizontal: 4 },
  device: { fontSize: 15, color: SECONDARY, marginHorizontal: 4, marginTop: 2, marginBottom: 16 },

  push: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    paddingLeft: 16,
    paddingRight: 4,
    paddingVertical: 6,
    marginBottom: 12,
  },
  pushText: { flex: 1, paddingVertical: 6 },
  pushTitle: { fontSize: 15, fontWeight: "600", color: INK },
  pushBody: { fontSize: 15, color: SECONDARY, marginTop: 1 },

  card: { backgroundColor: "#FFFFFF", borderRadius: 14, padding: 16, marginBottom: 12 },

  timer: {
    fontSize: 64,
    fontWeight: "700",
    color: INK,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
    letterSpacing: -1,
  },
  timerCaption: { fontSize: 15, color: SECONDARY, textAlign: "center", marginTop: -2 },

  metrics: { flexDirection: "row", alignItems: "center", marginTop: 20 },
  metric: { flex: 1, alignItems: "center" },
  metricValue: { fontSize: 22, fontWeight: "600", color: INK, fontVariant: ["tabular-nums"] },
  metricLabel: { fontSize: 13, color: SECONDARY, marginTop: 2 },
  metricDivider: { width: StyleSheet.hairlineWidth, height: 32, backgroundColor: SEPARATOR },

  motionRow: { flexDirection: "row", alignItems: "center", marginTop: 20 },
  motionLabel: { fontSize: 13, color: SECONDARY, width: 52 },
  motionTrack: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#E5E5EA",
    overflow: "hidden",
  },
  motionFill: { height: 4, borderRadius: 2, backgroundColor: TINT },
  motionValue: {
    fontSize: 13,
    color: SECONDARY,
    width: 52,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
  },

  actions: { flexDirection: "row", marginTop: 20 },
  primary: {
    flex: 1,
    minHeight: 50,
    borderRadius: 12,
    backgroundColor: TINT,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
  },
  primaryPaused: { backgroundColor: "#E5E5EA" },
  primaryLabel: { fontSize: 17, fontWeight: "600", color: "#FFFFFF" },
  primaryPausedLabel: { color: INK },
  secondary: {
    flex: 1,
    minHeight: 50,
    borderRadius: 12,
    backgroundColor: "#E5E5EA",
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryLabel: { fontSize: 17, fontWeight: "600", color: INK },
  hint: { fontSize: 13, color: SECONDARY, textAlign: "center", marginTop: 12 },

  input: {
    minHeight: 44,
    borderRadius: 10,
    backgroundColor: "#F2F2F7",
    paddingHorizontal: 12,
    fontSize: 17,
    color: INK,
  },
  save: {
    minHeight: 50,
    borderRadius: 12,
    backgroundColor: INK,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 10,
  },
  saveLabel: { fontSize: 17, fontWeight: "600", color: "#FFFFFF" },
  disabled: { opacity: 0.35 },
  resetLabel: { fontSize: 15, color: "#C4281C" },

  textButton: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  textButtonLabel: { fontSize: 15, fontWeight: "600", color: TINT },

  problem: { fontSize: 15, color: "#C4281C", marginHorizontal: 4, marginBottom: 12 },

  sectionTitle: {
    fontSize: 22,
    fontWeight: "700",
    color: INK,
    marginHorizontal: 4,
    marginTop: 12,
    marginBottom: 8,
  },
  empty: { fontSize: 15, color: SECONDARY, marginHorizontal: 4 },
  list: { backgroundColor: "#FFFFFF", borderRadius: 14 },
  row: { flexDirection: "row", alignItems: "center", paddingLeft: 16, paddingRight: 4, paddingVertical: 4 },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: SEPARATOR },
  rowText: { flex: 1, paddingVertical: 8 },
  rowTitle: { fontSize: 17, fontWeight: "600", color: INK },
  rowDetail: { fontSize: 15, color: SECONDARY, marginTop: 1, fontVariant: ["tabular-nums"] },
  deleteLabel: { fontSize: 15, color: "#C4281C" },
});
