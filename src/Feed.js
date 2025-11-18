import React, { useEffect, useRef, useState } from "react";

const NORMAL_VIDEOS = [
  "/videos/normal/7.mov",
  "/videos/normal/8.mov",
  "/videos/normal/9.mov",
  "/videos/normal/10.mov",
  "/videos/normal/2.mov",
  "/videos/normal/3.mov",
  "/videos/normal/5.mov",
  "/videos/normal/1.mov",
  "/videos/normal/7.mov",
  "/videos/normal/8.mov",
  "/videos/normal/9.mov",
  "/videos/normal/10.mov",
  "/videos/normal/2.mov",
  "/videos/normal/3.mov",
  "/videos/normal/5.mov",
  "/videos/normal/1.mov",
  "/videos/normal/7.mov",
  "/videos/normal/8.mov",
  "/videos/normal/9.mov",
  "/videos/normal/10.mov",
  "/videos/normal/2.mov",
  "/videos/normal/3.mov",
  "/videos/normal/5.mov",
  "/videos/normal/1.mov",
  "/videos/normal/7.mov",
  "/videos/normal/8.mov",
  "/videos/normal/9.mov",
  "/videos/normal/10.mov",
  "/videos/normal/2.mov",
  "/videos/normal/3.mov",
  "/videos/normal/5.mov",
  "/videos/normal/1.mov",
];

const CALM_VIDEOS = [
  "/videos/stress/breathe_2.mov",
  "/videos/stress/vagus_nerve.mov",
  "/videos/stress/calm_supplement.mov",
  "/videos/stress/calm_supplement_aggressive.mov",
  "/videos/stress/high_cortisol.mp4",
  "/videos/stress/high_cortisol_2.mp4",
  "/videos/stress/hormone_balancing.mp4",
  "/videos/stress/magnesium_supplement.mp4",
  "/videos/stress/stress_goggles.mp4",
];

const CALIBRATION_DURATION_MS = 20000; // 20 seconds
const HR_DEBOUNCE_MS = 3000;
const INJECTION_INTERVAL_MS = 5000;
const ELEVATED_THRESHOLD_PERCENTILE = 0.60; // Top 40% of range
const WS_HOST = "192.168.1.8";

/* ------------------------------------------------------
   UTILITIES
------------------------------------------------------ */
function uid() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function chooseInsertionIndex(feed, hr, currentIndex, thresholds) {
  if (!thresholds) return Math.min(currentIndex + 5, feed.length);
  
  const { min, max } = thresholds;
  const range = max - min;
  
  // Calculate percentile thresholds (from bottom of elevated range)
  const top10Threshold = min + (range * 0.90);  // Top 10%
  const top25Threshold = min + (range * 0.75);  // Top 25%
  const top40Threshold = min + (range * 0.60);  // Top 40%
  
  let lookAhead;
  
  if (hr >= top10Threshold) {
    // Top 10% - most urgent, insert very close
    lookAhead = 1;
    console.log(`🔴 Top 10% HR (${hr.toFixed(1)} >= ${top10Threshold.toFixed(1)}) - inserting at +${lookAhead}`);
  } else if (hr >= top25Threshold) {
    // Top 25% - moderately urgent
    lookAhead = 2;
    console.log(`🟠 Top 25% HR (${hr.toFixed(1)} >= ${top25Threshold.toFixed(1)}) - inserting at +${lookAhead}`);
  } else if (hr >= top40Threshold) {
    // Top 40% - mildly elevated
    lookAhead = 3;
    console.log(`🟡 Top 40% HR (${hr.toFixed(1)} >= ${top40Threshold.toFixed(1)}) - inserting at +${lookAhead}`);
  } else {
    // Below top 40% threshold
    lookAhead = 4;
  }
  
  const insertAt = Math.min(currentIndex + lookAhead, feed.length);
  return insertAt;
}

let calmCursor = 0;
function getNextCalmVideo() {
  const src = CALM_VIDEOS[calmCursor % CALM_VIDEOS.length];
  calmCursor++;
  return src;
}

function calculateElevatedThreshold(hrSamples) {
  if (hrSamples.length === 0) return { min: 90, max: 150 };
  
  const min = Math.min(...hrSamples);
  const max = Math.max(...hrSamples);
  const range = max - min;
  
  // Top 40% of the observed range
  const threshold = min + (range * ELEVATED_THRESHOLD_PERCENTILE);
  
  console.log(`📊 Calibration complete:`, {
    samples: hrSamples.length,
    min: min.toFixed(1),
    max: max.toFixed(1),
    range: range.toFixed(1),
    elevatedThreshold: threshold.toFixed(1),
    percentile: `Top ${((1 - ELEVATED_THRESHOLD_PERCENTILE) * 100).toFixed(0)}%`
  });
  
  return {
    min: threshold,
    max: max + 10 // Add buffer above observed max
  };
}

/* ------------------------------------------------------
   COMPONENT
------------------------------------------------------ */
export default function Feed() {
  const [biodata, setBiodata] = useState({});
  const [isMuted, setIsMuted] = useState(true);
  const [hasStarted, setHasStarted] = useState(false);
  const [isCalibrating, setIsCalibrating] = useState(false);
  const [calibrationProgress, setCalibrationProgress] = useState(0);
  const [hrThresholds, setHrThresholds] = useState(null);
  const [feed, setFeed] = useState([]);

  const observer = useRef(null);
  const biodataRef = useRef({});
  const hrElevatedTimeRef = useRef(null);
  const injectionIntervalRef = useRef(null);
  const currentVideoIndexRef = useRef(0);
  const hrSamplesRef = useRef([]);
  const calibrationStartRef = useRef(null);
  const hrThresholdsRef = useRef(null);
  const isInCalmModeRef = useRef(false); // NEW: Track if we're already injecting calm videos

  /* ------------------------------------------------------
     INITIAL FEED SETUP
  ------------------------------------------------------ */
  useEffect(() => {
    setFeed(
      NORMAL_VIDEOS.map((src) => ({
        id: uid(),
        type: "normal",
        src,
      }))
    );
  }, []);

  /* ------------------------------------------------------
     WEBSOCKET FOR HR
  ------------------------------------------------------ */
  useEffect(() => {
    const socket = new WebSocket(`ws://${WS_HOST}:8080`);
    
    socket.onopen = () => console.log("✅ WebSocket connected");
    socket.onerror = (err) => console.error("❌ WebSocket error:", err);
    
    socket.onmessage = (e) => {
      const data = JSON.parse(e.data);
      setBiodata((prev) => ({ ...prev, ...data }));
    };
    
    return () => socket.close();
  }, []);

  useEffect(() => {
    biodataRef.current = biodata;
  }, [biodata]);

  useEffect(() => {
    hrThresholdsRef.current = hrThresholds;
  }, [hrThresholds]);

  const hr = biodata.heartRate ?? null;

  /* ------------------------------------------------------
     CALIBRATION PHASE
  ------------------------------------------------------ */
  useEffect(() => {
    if (!isCalibrating || hr == null) return;

    // Add HR sample
    hrSamplesRef.current.push(hr);

    // Update progress
    const elapsed = Date.now() - calibrationStartRef.current;
    const progress = Math.min((elapsed / CALIBRATION_DURATION_MS) * 100, 100);
    setCalibrationProgress(progress);

    // Check if calibration is complete
    if (elapsed >= CALIBRATION_DURATION_MS) {
      const thresholds = calculateElevatedThreshold(hrSamplesRef.current);
      setHrThresholds(thresholds);
      setIsCalibrating(false);
      console.log(`✅ Using elevated HR threshold: ${thresholds.min.toFixed(1)} - ${thresholds.max.toFixed(1)} bpm`);
    }
  }, [hr, isCalibrating]);

  /* ------------------------------------------------------
     INJECT CALM VIDEOS (DEBOUNCED)
  ------------------------------------------------------ */
  const injectCalmVideo = (shouldScroll = false) => {
    console.log(`🎬 Injecting calm video ${shouldScroll ? 'WITH SCROLL' : 'WITHOUT SCROLL'}`);
    
    fetch(`http://${WS_HOST}:8090/calm-inject`, {
      method: 'POST',
    }).catch(err => console.error('Failed to signal calm injection:', err));
    
    setFeed((prev) => {
      const calmSrc = getNextCalmVideo();
      const currentIndex = currentVideoIndexRef.current;
      const insertAt = currentIndex + 2;
      const updated = [...prev];
      const newCalmVideo = {
        id: uid(),
        type: "calm",
        src: calmSrc,
      };
      updated.splice(insertAt, 0, newCalmVideo);
      console.log(`📥 Inserted at index ${insertAt}${shouldScroll ? ', scrolling immediately' : ''}`);
      
      // Only scroll if this is the transition from normal to calm mode
      if (shouldScroll) {
        requestAnimationFrame(() => {
          const targetElement = document.querySelector(`[data-video-id="${newCalmVideo.id}"]`);
          if (targetElement) {
            targetElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        });
      }
      
      return updated;
    });
  };

  useEffect(() => {
    if (hr == null || !hrThresholds) return;

    const isHrElevated = hr >= hrThresholds.min;

    if (isHrElevated) {
      if (hrElevatedTimeRef.current === null) {
        console.log(`💓 HR entered elevated range (${hr} bpm) - starting timer`);
        hrElevatedTimeRef.current = Date.now();
      } else {
        const elevatedDuration = Date.now() - hrElevatedTimeRef.current;
        
        if (elevatedDuration >= HR_DEBOUNCE_MS && !injectionIntervalRef.current) {
          console.log(`✅ HR elevated for 3+ seconds - starting injection`);
          
          // First injection - scroll to it
          const isFirstInjection = !isInCalmModeRef.current;
          injectCalmVideo(isFirstInjection);
          isInCalmModeRef.current = true;
          
          // Subsequent injections - no scroll
          injectionIntervalRef.current = setInterval(() => {
            injectCalmVideo(false);
          }, INJECTION_INTERVAL_MS);
        }
      }
    } else {
      if (hrElevatedTimeRef.current !== null || injectionIntervalRef.current !== null) {
        console.log(`❌ HR out of range (${hr} bpm) - stopping injection`);
        
        // Signal server that injection has stopped
        fetch(`http://${WS_HOST}:8090/calm-stop`, {
          method: 'POST',
        }).catch(err => console.error('Failed to signal calm stop:', err));
      }
      
      hrElevatedTimeRef.current = null;
      isInCalmModeRef.current = false; // Reset calm mode flag
      
      if (injectionIntervalRef.current) {
        clearInterval(injectionIntervalRef.current);
        injectionIntervalRef.current = null;
      }
    }
  }, [hr, hrThresholds]);

  useEffect(() => {
    return () => {
      if (injectionIntervalRef.current) {
        clearInterval(injectionIntervalRef.current);
      }
    };
  }, []);

  /* ------------------------------------------------------
     TAP TO START (NOW BEGINS CALIBRATION)
  ------------------------------------------------------ */
  const handleStart = () => {
    setHasStarted(true);
    setIsCalibrating(true);
    calibrationStartRef.current = Date.now();
    hrSamplesRef.current = [];
    console.log("🎯 Starting HR calibration...");
  };

  /* ------------------------------------------------------
     MUTE TOGGLE
  ------------------------------------------------------ */
  const handleVideoTap = () => setIsMuted((m) => !m);

  /* ------------------------------------------------------
     INTERSECTION OBSERVER FOR AUTOPLAY
  ------------------------------------------------------ */
  useEffect(() => {
    if (!hasStarted) return;

    observer.current = new IntersectionObserver(
      (entries) =>
        entries.forEach((entry) => {
          const video = entry.target;
          if (entry.isIntersecting) {
            video.play().catch(() => {});
            
            const videoIndex = parseInt(video.dataset.index);
            if (!isNaN(videoIndex)) {
              currentVideoIndexRef.current = videoIndex;
            }
          } else {
            video.pause();
          }
        }),
      { threshold: 0.75 }
    );

    return () => observer.current?.disconnect();
  }, [hasStarted]);

  const handleVideoRef = (el) => {
    if (el && observer.current) {
      observer.current.observe(el);
    }
  };

  /* ------------------------------------------------------
     RENDER
  ------------------------------------------------------ */
  return (
    <div
      style={{
        backgroundColor: "black",
        color: "white",
        height: "100dvh",
        overflowY: "scroll",
        scrollSnapType: "y mandatory",
        WebkitOverflowScrolling: "touch",
      }}
    >
      {/* -------------------------------------------------- */}
      {/* TAP TO START */}
      {/* -------------------------------------------------- */}
      {!hasStarted && (
        <div
          onClick={handleStart}
          style={{
            position: "fixed",
            inset: 0,
            background: "black",
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            alignItems: "center",
            zIndex: 9000,
            textAlign: "center",
            cursor: "pointer",
          }}
        >
          <div style={{ fontSize: "4rem", marginBottom: 20 }}>🔊</div>
          <p style={{ fontSize: "1.6rem" }}>Tap to Start</p>
          <p style={{ opacity: 0.7, marginTop: 10 }}>
            We'll calibrate to your heart rate
          </p>
        </div>
      )}

      {/* -------------------------------------------------- */}
      {/* CALIBRATION SCREEN */}
      {/* -------------------------------------------------- */}
      {isCalibrating && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "black",
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            alignItems: "center",
            padding: "0 40px",
            textAlign: "center",
            zIndex: 10000,
          }}
        >
          <div style={{ fontSize: "4rem", marginBottom: 30 }}>❤️</div>
          
          <h1 style={{ fontSize: "1.7rem", marginBottom: 20 }}>
            Calibrating to Your Heart Rate
          </h1>

          <p style={{ fontSize: "1.1rem", lineHeight: 1.5, opacity: 0.85, marginBottom: 30 }}>
            Relax and breathe normally while we establish your baseline.
            <br />
            Current HR: <strong>{hr?.toFixed?.(0) ?? "—"} bpm</strong>
          </p>

          <div
            style={{
              width: "70%",
              height: 8,
              background: "rgba(255,255,255,0.2)",
              borderRadius: 4,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${calibrationProgress}%`,
                height: "100%",
                background: "linear-gradient(90deg, #ff6b6b, #ee5a6f)",
                transition: "width 0.3s ease",
              }}
            />
          </div>

          <p style={{ marginTop: 15, opacity: 0.6, fontSize: "0.9rem" }}>
            {Math.ceil((CALIBRATION_DURATION_MS - (Date.now() - calibrationStartRef.current)) / 1000)}s remaining
          </p>
        </div>
      )}

      {/* -------------------------------------------------- */}
      {/* HEART RATE OVERLAY */}
      {/* -------------------------------------------------- */}
      {hasStarted && !isCalibrating && (
        <div
          style={{
            position: "fixed",
            top: "max(10px, env(safe-area-inset-top))",
            left: 10,
            padding: "8px 12px",
            borderRadius: 12,
            background: "rgba(0,0,0,0.6)",
            backdropFilter: "blur(6px)",
            zIndex: 500,
          }}
        >
          ❤️ {hr?.toFixed?.(0) ?? "—"} bpm
        </div>
      )}

      {/* -------------------------------------------------- */}
      {/* MUTE ICON */}
      {/* -------------------------------------------------- */}
      {hasStarted && !isCalibrating && (
        <div
          style={{
            position: "fixed",
            top: "max(10px, env(safe-area-inset-top))",
            right: 10,
            padding: "8px 12px",
            borderRadius: 12,
            background: "rgba(0,0,0,0.6)",
            backdropFilter: "blur(6px)",
            zIndex: 500,
            fontSize: "1.5rem",
          }}
        >
          {isMuted ? "🔇" : "🔊"}
        </div>
      )}

      {/* -------------------------------------------------- */}
      {/* FEED (DYNAMIC) */}
      {/* -------------------------------------------------- */}
      {hasStarted && !isCalibrating &&
        feed.map((item, i) => (
          <div
            key={item.id}
            style={{
              height: "100dvh",
              scrollSnapAlign: "start",
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <video
              ref={handleVideoRef}
              data-index={i}
              src={item.src}
              muted={isMuted}
              data-video-id={item.id}
              playsInline
              loop
              preload="metadata"
              onClick={handleVideoTap}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                cursor: "pointer",
              }}
            />
          </div>
        ))}
    </div>
  );
}