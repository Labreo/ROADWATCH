package expo.modules.ridemotion

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.HandlerThread
import android.os.PowerManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlin.math.sqrt

/**
 * Bump Radar's motion source on Android.
 *
 * expo-sensors' DeviceMotion stops its sensors when the app goes to the
 * background and only delivers readings on screen frames, so a locked phone
 * feels nothing; without an extra permission it also samples at about 5 Hz.
 * This module reads the accelerometer and gyroscope at ~100 Hz on its own
 * thread, keeps the CPU awake (partial wake lock) only while a ride runs, and
 * sends each reading to JavaScript. The expo-location foreground service keeps
 * the app process alive during the ride.
 */
class RideMotionModule : Module(), SensorEventListener {
  private var sensorManager: SensorManager? = null
  private var thread: HandlerThread? = null
  private var wakeLock: PowerManager.WakeLock? = null
  @Volatile private var rotationDegPerSec = 0.0
  @Volatile private var lastEmit = 0L
  @Volatile private var intervalMs = 10L

  override fun definition() = ModuleDefinition {
    Name("RideMotion")

    Events("onMotion")

    Function("isAvailable") {
      val manager = appContext.reactContext?.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
      manager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) != null
    }

    Function("start") { periodMs: Int ->
      startSensors(periodMs)
    }

    Function("stop") {
      stopSensors()
    }

    OnDestroy {
      stopSensors()
    }
  }

  private fun startSensors(periodMs: Int) {
    if (thread != null) return
    val context = appContext.reactContext ?: return
    val manager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager ?: return
    intervalMs = periodMs.toLong().coerceIn(5L, 100L)
    val looperThread = HandlerThread("RideMotion").also { it.start() }
    val handler = Handler(looperThread.looper)
    // 10 ms = 100 Hz, under Android 12's 200 Hz cap for apps without HIGH_SAMPLING_RATE_SENSORS.
    val periodUs = (intervalMs * 1000L).toInt()
    manager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)?.let { manager.registerListener(this, it, periodUs, handler) }
    manager.getDefaultSensor(Sensor.TYPE_GYROSCOPE)?.let { manager.registerListener(this, it, periodUs, handler) }
    sensorManager = manager
    thread = looperThread
    val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "roadwatch:bump-radar").apply {
      setReferenceCounted(false)
      acquire(6L * 60 * 60 * 1000) // safety timeout: 6 hours
    }
  }

  private fun stopSensors() {
    sensorManager?.unregisterListener(this)
    sensorManager = null
    thread?.quitSafely()
    thread = null
    wakeLock?.let { if (it.isHeld) it.release() }
    wakeLock = null
  }

  override fun onSensorChanged(event: SensorEvent) {
    when (event.sensor.type) {
      Sensor.TYPE_GYROSCOPE -> {
        val (x, y, z) = Triple(event.values[0], event.values[1], event.values[2])
        rotationDegPerSec = Math.toDegrees(sqrt((x * x + y * y + z * z).toDouble()))
      }
      Sensor.TYPE_ACCELEROMETER -> {
        val now = System.currentTimeMillis()
        if (now - lastEmit < intervalMs) return
        lastEmit = now
        // Acceleration including gravity, m/s². The detector tracks gravity itself,
        // so the sign convention (which differs from iOS) does not matter.
        sendEvent(
          "onMotion",
          mapOf(
            "t" to now.toDouble(),
            "ax" to event.values[0].toDouble(),
            "ay" to event.values[1].toDouble(),
            "az" to event.values[2].toDouble(),
            "rotation" to rotationDegPerSec,
          )
        )
      }
    }
  }

  override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
}
