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

const STRESS_VIDEOS = [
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


const SERVER = "192.168.1.8:8090";
const CALIBRATION_TIME = 20000; // 20 seconds
const POLL_INTERVAL = 1000; // Check HR every second

// ====== DEBUG SETTINGS ======
const DEBUG_MODE = true; // Set to false for production
const DEBUG_HR_THRESHOLD = 85; // Manual threshold when DEBUG_MODE is true
// ============================

function uid() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export default function Feed() {
  const [hasStarted, setHasStarted] = useState(false);
  const [isCalibrating, setIsCalibrating] = useState(false);
  const [calibrationProgress, setCalibrationProgress] = useState(0);
  const [heartRate, setHeartRate] = useState(null);
  const [hrThreshold, setHrThreshold] = useState(DEBUG_MODE ? DEBUG_HR_THRESHOLD : null);
  const [isMuted, setIsMuted] = useState(true);
  const [feed, setFeed] = useState([]);
  
  const hrSamples = useRef([]);
  const calibrationStart = useRef(null);
  const currentIndex = useRef(0);
  const stressVideoIndex = useRef(0);
  const isStressed = useRef(false);
  const videoRefs = useRef(new Map());

  // Initialize feed with normal videos
  useEffect(() => {
    setFeed(NORMAL_VIDEOS.map(src => ({ id: uid(), type: "normal", src })));
  }, []);

  // Poll heart rate from server
  useEffect(() => {
    if (!hasStarted) return;
    
    const interval = setInterval(async () => {
      try {
        const res = await fetch(`http://${SERVER}/heart`);
        const data = await res.json();
        setHeartRate(data.heartRate);
      } catch (err) {
        console.error("Failed to fetch HR:", err);
      }
    }, POLL_INTERVAL);
    
    return () => clearInterval(interval);
  }, [hasStarted]);

  // Calibration phase
  useEffect(() => {
    if (DEBUG_MODE) return; // Skip calibration in debug mode
    if (!isCalibrating || heartRate == null) return;

    hrSamples.current.push(heartRate);
    
    const elapsed = Date.now() - calibrationStart.current;
    setCalibrationProgress((elapsed / CALIBRATION_TIME) * 100);

    if (elapsed >= CALIBRATION_TIME) {
      const samples = hrSamples.current;
      const min = Math.min(...samples);
      const max = Math.max(...samples);
      const range = max - min;
      
      // Threshold = top 40% of range
      const threshold = min + (range * 0.6);
      
      setHrThreshold(threshold);
      setIsCalibrating(false);
      console.log(`✅ Threshold set: ${threshold.toFixed(1)} bpm (range: ${min.toFixed(1)}-${max.toFixed(1)})`);
    }
  }, [heartRate, isCalibrating]);

  // Monitor heart rate and inject stress content
  useEffect(() => {
    if (heartRate == null || hrThreshold == null) return;

    const elevated = heartRate >= hrThreshold;

    // Transitioning TO stressed
    if (elevated && !isStressed.current) {
      console.log(`🚨 HR elevated: ${heartRate.toFixed(1)} >= ${hrThreshold.toFixed(1)}`);
      isStressed.current = true;
      
      // Notify server (Arduino will poll this)
      fetch(`http://${SERVER}/calm-state`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ calmInjecting: true })
      });
      
      // Inject stress video right after current video
      setFeed(prev => {
        const stressVideo = STRESS_VIDEOS[stressVideoIndex.current % STRESS_VIDEOS.length];
        stressVideoIndex.current++;
        
        const insertAt = currentIndex.current + 1;
        const updated = [...prev];
        updated.splice(insertAt, 0, {
          id: uid(),
          type: "stress",
          src: stressVideo
        });
        
        console.log(`📥 Injected stress video at index ${insertAt}`);
        return updated;
      });
    }
    
    // Transitioning FROM stressed
    else if (!elevated && isStressed.current) {
      console.log(`✅ HR normalized: ${heartRate.toFixed(1)} < ${hrThreshold.toFixed(1)}`);
      isStressed.current = false;
      
      // Notify server
      fetch(`http://${SERVER}/calm-state`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ calmInjecting: false })
      });
    }
  }, [heartRate, hrThreshold]);

  // Start calibration (or skip if debug mode)
  const handleStart = () => {
    setHasStarted(true);
    
    if (DEBUG_MODE) {
      // Skip calibration in debug mode
      setIsCalibrating(false);
      console.log(`🐛 Debug mode: Using threshold ${DEBUG_HR_THRESHOLD} bpm`);
    } else {
      // Normal calibration flow
      setIsCalibrating(true);
      calibrationStart.current = Date.now();
      hrSamples.current = [];
    }
  };

  // Manual scroll-based video management
  useEffect(() => {
    if (!hasStarted || isCalibrating) return;

    const container = document.querySelector('[data-feed-container]');
    if (!container) return;

    const handleScroll = () => {
      const videos = Array.from(videoRefs.current.values());
      
      videos.forEach((video, index) => {
        if (!video) return;
        
        const rect = video.getBoundingClientRect();
        const isInView = rect.top >= 0 && rect.top < window.innerHeight * 0.5;
        
        if (isInView) {
          // This video is in view
          currentIndex.current = index;
          
          // Play this video
          video.play().catch(err => {
            console.error('Play failed:', err);
          });
        } else {
          // Pause other videos
          video.pause();
        }
      });
    };

    container.addEventListener('scroll', handleScroll);
    
    // Play first video on mount
    setTimeout(() => {
      const firstVideo = videoRefs.current.get(feed[0]?.id);
      if (firstVideo) {
        firstVideo.play().catch(err => console.error('Initial play failed:', err));
      }
    }, 100);

    return () => container.removeEventListener('scroll', handleScroll);
  }, [hasStarted, isCalibrating, feed]);

  const setVideoRef = (id) => (el) => {
    if (el) {
      videoRefs.current.set(id, el);
    } else {
      videoRefs.current.delete(id);
    }
  };

  return (
    <div
      data-feed-container
      style={{
        backgroundColor: "black",
        color: "white",
        height: "100dvh",
        overflowY: "scroll",
        scrollSnapType: "y mandatory",
      }}
    >
      {/* Tap to Start */}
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
            cursor: "pointer",
            zIndex: 9000,
          }}
        >
          <div style={{ fontSize: "4rem", marginBottom: 20 }}>🔊</div>
          <p style={{ fontSize: "1.6rem" }}>Tap to Start</p>
          <p style={{ opacity: 0.7, marginTop: 10 }}>
            {DEBUG_MODE ? "Debug Mode - No Calibration" : "We'll calibrate to your heart rate"}
          </p>
        </div>
      )}

      {/* Calibration Screen */}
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
            Calibrating Your Heart Rate
          </h1>
          <p style={{ fontSize: "1.1rem", marginBottom: 30 }}>
            Current: <strong>{heartRate?.toFixed(0) ?? "—"} bpm</strong>
          </p>
          <div
            style={{
              width: "70%",
              height: 8,
              background: "rgba(255,255,255,0.2)",
              borderRadius: 4,
            }}
          >
            <div
              style={{
                width: `${calibrationProgress}%`,
                height: "100%",
                background: "#ff6b6b",
                transition: "width 0.3s",
              }}
            />
          </div>
          <p style={{ marginTop: 15, opacity: 0.6 }}>
            {Math.ceil((CALIBRATION_TIME - (Date.now() - calibrationStart.current)) / 1000)}s remaining
          </p>
        </div>
      )}

      {/* HR Display */}
      {hasStarted && !isCalibrating && (
        <>
          <div
            style={{
              position: "fixed",
              top: 10,
              left: 10,
              padding: "8px 12px",
              borderRadius: 12,
              background: "rgba(0,0,0,0.6)",
              zIndex: 500,
            }}
          >
            ❤️ {heartRate?.toFixed(0) ?? "—"} bpm
            {DEBUG_MODE && (
              <span style={{ marginLeft: 8, opacity: 0.7, fontSize: "0.8rem" }}>
                (threshold: {hrThreshold})
              </span>
            )}
          </div>
          <div
            style={{
              position: "fixed",
              top: 10,
              right: 10,
              padding: "8px 12px",
              borderRadius: 12,
              background: "rgba(0,0,0,0.6)",
              zIndex: 500,
              fontSize: "1.5rem",
              cursor: "pointer",
            }}
            onClick={() => setIsMuted(!isMuted)}
          >
            {isMuted ? "🔇" : "🔊"}
          </div>
        </>
      )}

      {/* Video Feed */}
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
              position: "relative",
            }}
          >
            <video
              ref={setVideoRef(item.id)}
              src={item.src}
              muted={isMuted}
              playsInline
              loop
              preload="auto"
              onClick={() => setIsMuted(!isMuted)}
              onError={(e) => {
                console.error(`❌ Video error [${i}]:`, item.src, e.target.error);
              }}
              onLoadedData={() => {
                console.log(`✅ Video loaded [${i}]:`, item.src);
              }}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                cursor: "pointer",
                backgroundColor: "black",
              }}
            />
          </div>
        ))}
    </div>
  );
}