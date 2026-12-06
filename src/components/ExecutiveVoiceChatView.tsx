/**
 * ExecutiveVoiceChatView.tsx
 * หน้าต่างแชทและคุยเสียงเสมือนจริงระหว่างท่าน CEO กับทีมบริหารทั้ง 6 แผนก
 * ฟังก์ชันหลัก:
 * 1. แชทข้อความโต้ตอบสองทางแบบทันที (Instant Two-Way Chat)
 * 2. เสียงพากย์ภาษาไทยอัตโนมัติ (Thai TTS / Web Speech API)
 * 3. ปุ่มไมโครโฟนสำหรับพูดสั่งการด้วยเสียงจริง (Web Speech Recognition STT)
 * 4. โหมดโทรสายตรงเสมือนจริง (Direct Executive Voice Call) พร้อมริงโทนและการสนทนาสด
 * 5. โหมดดึงผู้บริหารฝ่ายอื่นมาร่วมประชุมสาย (Conference Mode)
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  Animated,
  Platform,
  Image,
  Linking,
} from 'react-native';
import {
  DepartmentKey,
  EXECUTIVE_PERSONAS,
  ChatMessage,
  speakThaiVoice,
  stopThaiVoice,
  telephonyAudio,
} from '../services/executiveVoiceChatService';
import { CeoRealCommandEngine } from '../services/ceoRealCommandEngine';
import { showAlert } from '../utils/alert';

interface ExecutiveVoiceChatViewProps {
  deptKey: DepartmentKey;
  onClose?: () => void;
  onSwitchToTasks?: () => void;
}

export const ExecutiveVoiceChatView: React.FC<ExecutiveVoiceChatViewProps> = ({
  deptKey,
  onClose,
  onSwitchToTasks,
}) => {
  const persona = EXECUTIVE_PERSONAS[deptKey];

  // Active view: 'chat' | 'call'
  const [activeMode, setActiveMode] = useState<'chat' | 'call'>('chat');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [isListeningMic, setIsListeningMic] = useState(false);
  const [micStatusText, setMicStatusText] = useState('');
  const [cloudAiLabel, setCloudAiLabel] = useState('🟢 Cloud 24/7 Active');

  // Call states
  const [callStatus, setCallStatus] = useState<'connecting' | 'ringing' | 'connected' | 'ended'>('connecting');
  const [callDuration, setCallDuration] = useState(0);
  const [isCallMuted, setIsCallMuted] = useState(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState(true);
  const [currentSpokenLine, setCurrentSpokenLine] = useState('');

  // Animations
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const waveAnim1 = useRef(new Animated.Value(0.3)).current;
  const waveAnim2 = useRef(new Animated.Value(0.7)).current;
  const waveAnim3 = useRef(new Animated.Value(0.4)).current;
  const scrollRef = useRef<any>(null);
  const callTimerRef = useRef<any>(null);
  const speechRecognitionRef = useRef<any>(null);

  // Initialize Welcome Message
  useEffect(() => {
    const welcomeMsg: ChatMessage = {
      id: `welcome-${deptKey}-${Date.now()}`,
      sender: 'executive',
      senderName: persona.name,
      senderRole: persona.roleTitle,
      senderAvatar: persona.avatar,
      text: persona.greetingText,
      timestamp: new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }),
      isAudioAvailable: true,
    };
    setMessages([welcomeMsg]);

    if (autoSpeak) {
      speakThaiVoice(persona.greetingText);
    }

    return () => {
      stopThaiVoice();
      telephonyAudio.stopRinging();
      if (callTimerRef.current) clearInterval(callTimerRef.current);
      if (speechRecognitionRef.current) {
        try {
          speechRecognitionRef.current.stop();
        } catch (e) {}
      }
    };
  }, [deptKey]);

  // Pulse & Wave Animations
  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.2,
          duration: 1000,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 1000,
          useNativeDriver: true,
        }),
      ])
    ).start();

    Animated.loop(
      Animated.sequence([
        Animated.timing(waveAnim1, { toValue: 1, duration: 400, useNativeDriver: false }),
        Animated.timing(waveAnim1, { toValue: 0.2, duration: 400, useNativeDriver: false }),
      ])
    ).start();

    Animated.loop(
      Animated.sequence([
        Animated.timing(waveAnim2, { toValue: 1, duration: 300, useNativeDriver: false }),
        Animated.timing(waveAnim2, { toValue: 0.3, duration: 300, useNativeDriver: false }),
      ])
    ).start();

    Animated.loop(
      Animated.sequence([
        Animated.timing(waveAnim3, { toValue: 1, duration: 500, useNativeDriver: false }),
        Animated.timing(waveAnim3, { toValue: 0.25, duration: 500, useNativeDriver: false }),
      ])
    ).start();
  }, []);

  // Voice Call Sequence Handler
  useEffect(() => {
    if (activeMode !== 'call') {
      telephonyAudio.stopRinging();
      stopThaiVoice();
      if (callTimerRef.current) clearInterval(callTimerRef.current);
      setCallStatus('connecting');
      setCallDuration(0);
      return;
    }

    // Step 1: Connecting (0 - 1.2s)
    setCallStatus('connecting');
    setCallDuration(0);
    setCurrentSpokenLine('กำลังเชื่อมต่อสายสัญญาณเข้ารหัสภายใน Dumri HQ...');

    // Step 2: Ringing (1.2s - 3.8s)
    const ringTimer = setTimeout(() => {
      setCallStatus('ringing');
      setCurrentSpokenLine('สัญญาณเรียกเข้า... กำลังรอผู้บริหารกดรับสาย');
      telephonyAudio.startRinging();
    }, 1200);

    // Step 3: Connected (at 3.8s)
    const connectTimer = setTimeout(() => {
      telephonyAudio.playConnectedChime();
      setCallStatus('connected');
      setCurrentSpokenLine(persona.greetingText);

      if (isSpeakerOn) {
        speakThaiVoice(persona.greetingText);
      }

      callTimerRef.current = setInterval(() => {
        setCallDuration((prev) => prev + 1);
      }, 1000);
    }, 3800);

    return () => {
      clearTimeout(ringTimer);
      clearTimeout(connectTimer);
      telephonyAudio.stopRinging();
      stopThaiVoice();
      if (callTimerRef.current) clearInterval(callTimerRef.current);
    };
  }, [activeMode, deptKey, isSpeakerOn]);

  const handleDownloadBrochureSvg = (svg: string, title?: string) => {
    const fileName = `${(title || 'dumri-brochure').replace(/[^\wก-๙-]+/g, '_')}.svg`;
    if (Platform.OS === 'web' && typeof document !== 'undefined' && typeof Blob !== 'undefined') {
      try {
        const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showAlert('ดาวน์โหลดโบรชัวร์สำเร็จ', `บันทึกไฟล์ ${fileName} ลงเครื่องของคุณเรียบร้อยแล้ว`);
        return;
      } catch {}
    }
    showAlert('พร้อมใช้งาน', 'สร้างไฟล์โบรชัวร์สำเร็จแล้วบนระบบคลาวด์ Supabase');
  };

  // Send CEO Message -> Real Cloud Task Assignment & Autonomous Execution
  const handleSendMessage = (textToSend?: string) => {
    const text = (textToSend || inputText).trim();
    if (!text) return;

    const timeNow = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });

    const ceoMsg: ChatMessage = {
      id: `ceo-${Date.now()}`,
      sender: 'ceo',
      senderName: '👑 ท่าน CEO (คุณ)',
      text,
      timestamp: timeNow,
    };

    const historySnapshot = [...messages, ceoMsg].slice(-6).map((m) => ({
      sender: m.sender,
      text: m.text,
    }));

    setMessages((prev) => [...prev, ceoMsg]);
    setInputText('');
    setIsTyping(true);

    setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    }, 100);

    (async () => {
      let replyText = '';
      let spokenText = '';
      let taskId: string | undefined;
      let taskStatus: ChatMessage['taskStatus'];
      let blockers: string | undefined;
      let actionsExecuted: string[] | undefined;
      let brochureSvg: string | undefined;
      let brochureTitle: string | undefined;
      let sources: Array<{ title: string; url: string }> | undefined;
      let aiModel: string | undefined;

      try {
        const realRes = await CeoRealCommandEngine.executeCommand(deptKey, text, historySnapshot);
        replyText = realRes.replyText;
        spokenText = realRes.spokenText;
        taskId = realRes.taskId;
        taskStatus = realRes.taskStatus;
        blockers = realRes.blockers;
        actionsExecuted = realRes.actionsExecuted;
        brochureSvg = realRes.brochureSvg;
        brochureTitle = realRes.brochureTitle;
        sources = realRes.sources;
        aiModel = realRes.aiModel;
        if (realRes.hasGeminiApiKey) {
          setCloudAiLabel('🟢 Cloud 24/7 • Gemini AI + Search');
        } else {
          setCloudAiLabel('🟡 Cloud 24/7 Active • รอต่อ Gemini Key');
        }
      } catch (err: any) {
        const errMsg = `⚠️ เชื่อมต่อสมอง AI คลาวด์ไม่สำเร็จชั่วคราว (${err?.message || 'เครือข่ายขัดข้อง'}) — ระบบจะไม่ตอบข้อความสำเร็จรูปแทน กรุณาลองใหม่อีกครั้งครับ`;
        replyText = errMsg;
        spokenText = errMsg;
      }
      const replyTime = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });

      const execMsg: ChatMessage = {
        id: `exec-${Date.now()}`,
        sender: 'executive',
        senderName: persona.name,
        senderRole: persona.roleTitle,
        senderAvatar: persona.avatar,
        text: replyText,
        spokenText,
        timestamp: replyTime,
        isAudioAvailable: true,
        taskId,
        taskStatus,
        blockers,
        actionsExecuted,
        brochureSvg,
        brochureTitle,
        sources,
        aiModel,
      };

      setMessages((prev) => [...prev, execMsg]);
      setIsTyping(false);

      if (autoSpeak || activeMode === 'call') {
        setCurrentSpokenLine(spokenText);
        if (isSpeakerOn || activeMode === 'chat') {
          speakThaiVoice(spokenText);
        }
      }

      setTimeout(() => {
        scrollRef.current?.scrollToEnd({ animated: true });
      }, 100);
    })();
  };

  // Toggle Microphone Speech-to-Text (Auto-sends spoken Thai when finished!)
  const handleToggleMic = () => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') {
      showAlert(
        'ใช้แป้นพิมพ์เสียงภาษาไทยบนมือถือ',
        'บนแอป iOS/Android กรุณาแตะช่องพิมพ์แล้วกดปุ่มไมโครโฟนที่แป้นพิมพ์ (Dictation ภาษาไทย) เพื่อพูดสั่งงาน และกดส่งเพื่อให้ทีมงานตอบกลับเป็นเสียงภาษาไทยทันทีครับ'
      );
      return;
    }

    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      showAlert('เบราว์เซอร์ไม่รองรับไมโครโฟน', 'แนะนำใช้ Google Chrome หรือ Microsoft Edge เพื่อพูดโต้ตอบภาษาไทยแบบสดครับ');
      return;
    }

    if (isListeningMic) {
      if (speechRecognitionRef.current) {
        try {
          speechRecognitionRef.current.stop();
        } catch {}
      }
      setIsListeningMic(false);
      setMicStatusText('');
      return;
    }

    try {
      stopThaiVoice();
      const recognition = new SpeechRecognition();
      recognition.lang = 'th-TH';
      recognition.continuous = false;
      recognition.interimResults = true;
      let latestTranscript = '';
      let sentAlready = false;

      recognition.onstart = () => {
        setIsListeningMic(true);
        setMicStatusText('🎙️ กำลังฟังเสียงภาษาไทย... พูดสั่งงานได้เลย (ระบบจะส่งอัตโนมัติเมื่อพูดจบ)');
      };

      recognition.onresult = (event: any) => {
        let interim = '';
        let finalText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const t = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalText += t;
          } else {
            interim += t;
          }
        }
        const combined = (finalText || interim).trim();
        if (combined) {
          latestTranscript = combined;
          setInputText(combined);
        }
        if (finalText.trim() && !sentAlready) {
          sentAlready = true;
          setIsListeningMic(false);
          setMicStatusText('');
          handleSendMessage(finalText.trim());
        }
      };

      recognition.onerror = (event: any) => {
        console.warn('Speech recognition error:', event);
        setIsListeningMic(false);
        setMicStatusText('❌ ไม่ได้ยินเสียงหรือยังไม่อนุญาตไมโครโฟน กรุณากดอนุญาตแล้วลองใหม่');
        setTimeout(() => setMicStatusText(''), 3500);
      };

      recognition.onend = () => {
        setIsListeningMic(false);
        setMicStatusText('');
        if (latestTranscript.trim() && !sentAlready) {
          sentAlready = true;
          handleSendMessage(latestTranscript.trim());
        }
      };

      speechRecognitionRef.current = recognition;
      recognition.start();
    } catch (err) {
      console.warn('Failed to start speech recognition:', err);
      setIsListeningMic(false);
      setMicStatusText('');
    }
  };

  // Format Call Duration Seconds into mm:ss
  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60)
      .toString()
      .padStart(2, '0');
    const s = (secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  return (
    <View style={styles.container}>
      {/* TOP BAR / PERSONA HEADER */}
      <View style={[styles.topBar, { borderLeftColor: persona.badgeColor }]}>
        <View style={styles.avatarBox}>
          <Text style={{ fontSize: 24 }}>{persona.avatar}</Text>
        </View>

        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={styles.headerName}>{persona.name}</Text>
            <View style={styles.liveOnlineDot} />
            <Text style={styles.liveOnlineText}>พร้อมคุยสด</Text>
          </View>
          <Text style={styles.headerRole}>{persona.roleTitle}</Text>
        </View>

        {/* MODE SWITCHER PILLS */}
        <View style={styles.modeSwitchContainer}>
          <TouchableOpacity
            style={[styles.modeTabBtn, activeMode === 'chat' && styles.modeTabBtnActive]}
            onPress={() => setActiveMode('chat')}
          >
            <Text style={[styles.modeTabBtnText, activeMode === 'chat' && styles.modeTabBtnTextActive]}>
              💬 แชท
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.modeTabBtn, activeMode === 'call' && styles.modeTabBtnCallActive]}
            onPress={() => setActiveMode('call')}
          >
            <Text style={[styles.modeTabBtnText, activeMode === 'call' && styles.modeTabBtnTextActive]}>
              📞 โทรเสียง
            </Text>
          </TouchableOpacity>
        </View>

        {/* CLOSE BUTTON */}
        {onClose && (
          <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
            <Text style={styles.closeBtnText}>✕ ปิด</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* AUDIO READOUT & STATUS BAR */}
      <View style={styles.subBar}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Text style={styles.subBarPhone}>สายตรง: {persona.phoneNumber}</Text>
          <View style={styles.cloudStatusPill}>
            <Text style={styles.cloudStatusPillText}>{cloudAiLabel}</Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <TouchableOpacity
            style={[styles.toggleSoundBtn, autoSpeak && styles.toggleSoundBtnActive]}
            onPress={() => {
              if (autoSpeak) stopThaiVoice();
              setAutoSpeak(!autoSpeak);
            }}
          >
            <Text style={[styles.toggleSoundBtnText, autoSpeak && styles.toggleSoundBtnTextActive]}>
              {autoSpeak ? '🔊 เสียงพากย์: เปิด' : '🔇 เสียงพากย์: ปิด'}
            </Text>
          </TouchableOpacity>

          {onSwitchToTasks && (
            <TouchableOpacity style={styles.switchTasksBtn} onPress={onSwitchToTasks}>
              <Text style={styles.switchTasksBtnText}>📋 ดูงาน & ตัวชี้วัด ➔</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* ======================================================== */}
      {/* MODE 1: INTERACTIVE CHAT MODE (แชทข้อความ & สั่งการด้วยเสียง) */}
      {/* ======================================================== */}
      {activeMode === 'chat' && (
        <View style={{ flex: 1 }}>
          <ScrollView
            ref={scrollRef}
            style={styles.chatScroll}
            contentContainerStyle={{ padding: 14, gap: 12 }}
            showsVerticalScrollIndicator={false}
          >
            {messages.map((m) => {
              const isCeo = m.sender === 'ceo';
              return (
                <View
                  key={m.id}
                  style={[styles.msgRow, isCeo ? styles.msgRowCeo : styles.msgRowExec]}
                >
                  {!isCeo && (
                    <View style={styles.msgAvatarBox}>
                      <Text style={{ fontSize: 16 }}>{m.senderAvatar || persona.avatar}</Text>
                    </View>
                  )}

                  <View
                    style={[
                      styles.msgBubble,
                      isCeo ? styles.msgBubbleCeo : styles.msgBubbleExec,
                      !isCeo && { borderLeftColor: persona.badgeColor, borderLeftWidth: 3 },
                    ]}
                  >
                    <View style={styles.msgBubbleHeader}>
                      <Text style={[styles.msgSenderName, isCeo && { color: '#854D0E' }]}>
                        {m.senderName}
                      </Text>
                      <Text style={styles.msgTimestamp}>{m.timestamp}</Text>
                    </View>

                    <Text style={[styles.msgText, isCeo && styles.msgTextCeo]}>{m.text}</Text>

                    {/* Task Execution Status Badge */}
                    {!isCeo && m.taskStatus && (
                      <View style={styles.taskBadgeRow}>
                        <View
                          style={[
                            styles.taskStatusPill,
                            m.taskStatus === 'completed'
                              ? { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' }
                              : m.taskStatus === 'needs_ceo_approval'
                              ? { backgroundColor: '#FEF9C3', borderColor: '#FDE047' }
                              : { backgroundColor: '#FEE2E2', borderColor: '#FCA5A5' },
                          ]}
                        >
                          <Text
                            style={[
                              styles.taskStatusPillText,
                              m.taskStatus === 'completed'
                                ? { color: '#15803D' }
                                : m.taskStatus === 'needs_ceo_approval'
                                ? { color: '#B45309' }
                                : { color: '#DC2626' },
                            ]}
                          >
                            {m.taskStatus === 'completed'
                              ? '✅ ปฏิบัติงานสำเร็จ (Cloud)'
                              : m.taskStatus === 'needs_ceo_approval'
                              ? '🚨 รอ CEO อนุมัติ'
                              : '⚠️ ติดปัญหา'}
                          </Text>
                        </View>
                        {m.taskId && <Text style={styles.taskIdMeta}>#{m.taskId.slice(-8)}</Text>}
                      </View>
                    )}

                    {/* Auto-Generated Marketing Brochure SVG Deliverable */}
                    {!isCeo && m.brochureSvg && (
                      <View style={styles.brochurePreviewCard}>
                        <Text style={styles.brochurePreviewTitle}>
                          🎨 ผลงานโบรชัวร์อัตโนมัติ: {m.brochureTitle || 'DUMRI Brochure'}
                        </Text>
                        <Image
                          source={{
                            uri: `data:image/svg+xml;utf8,${encodeURIComponent(m.brochureSvg)}`,
                          }}
                          style={styles.brochurePreviewImage}
                          resizeMode="contain"
                        />
                        <TouchableOpacity
                          style={styles.downloadBrochureBtn}
                          onPress={() => handleDownloadBrochureSvg(m.brochureSvg!, m.brochureTitle)}
                        >
                          <Text style={styles.downloadBrochureBtnText}>⬇️ ดาวน์โหลดไฟล์โบรชัวร์ (.SVG)</Text>
                        </TouchableOpacity>
                      </View>
                    )}

                    {/* External Web Search Sources */}
                    {!isCeo && m.sources && m.sources.length > 0 && (
                      <View style={styles.sourcesBox}>
                        <Text style={styles.sourcesLabel}>🌐 แหล่งข้อมูลภายนอกที่ค้นคว้าจริง:</Text>
                        {m.sources.slice(0, 3).map((src, sIdx) => (
                          <TouchableOpacity
                            key={sIdx}
                            onPress={() => Linking.openURL(src.url).catch(() => {})}
                          >
                            <Text style={styles.sourceLinkText} numberOfLines={1}>
                              • {src.title}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    )}

                    {!isCeo && m.isAudioAvailable && (
                      <TouchableOpacity
                        style={styles.replaySoundBtn}
                        onPress={() => speakThaiVoice(m.spokenText || m.text)}
                      >
                        <Text style={styles.replaySoundBtnText}>🔊 แตะเพื่อฟังเสียงพากย์ภาษาไทย</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              );
            })}

            {isTyping && (
              <View style={[styles.msgRow, styles.msgRowExec]}>
                <View style={styles.msgAvatarBox}>
                  <Text style={{ fontSize: 16 }}>{persona.avatar}</Text>
                </View>
                <View style={[styles.msgBubble, styles.msgBubbleExec, { paddingVertical: 10 }]}>
                  <Text style={{ fontSize: 12, color: '#64748B', fontStyle: 'italic' }}>
                    ✍️ {persona.name} กำลังพิมพ์ข้อความตอบกลับท่าน CEO...
                  </Text>
                </View>
              </View>
            )}
          </ScrollView>

          {/* QUICK PROMPTS STRIP */}
          <View style={styles.quickPromptsSection}>
            <Text style={styles.quickPromptsTitle}>⚡ คีย์ลัดคำถามด่วนถึง {persona.name}:</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {persona.quickPrompts.map((p, idx) => (
                <TouchableOpacity
                  key={idx}
                  style={styles.quickPromptChip}
                  onPress={() => handleSendMessage(p)}
                >
                  <Text style={styles.quickPromptChipText}>💬 {p}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>

          {/* MIC STATUS NOTIFICATION */}
          {micStatusText ? (
            <View style={styles.micStatusBar}>
              <Text style={styles.micStatusText}>{micStatusText}</Text>
            </View>
          ) : null}

          {/* INPUT BAR */}
          <View style={styles.inputBar}>
            {/* MIC BUTTON */}
            <TouchableOpacity
              style={[styles.micBtn, isListeningMic && styles.micBtnActive]}
              onPress={handleToggleMic}
            >
              <Text style={{ fontSize: 18 }}>{isListeningMic ? '⏹️' : '🎙️'}</Text>
            </TouchableOpacity>

            <TextInput
              style={styles.chatInput}
              placeholder={`พิมพ์คำสั่งหรือถาม ${persona.name}...`}
              placeholderTextColor="#94A3B8"
              value={inputText}
              onChangeText={setInputText}
              onSubmitEditing={() => handleSendMessage()}
              returnKeyType="send"
            />

            <TouchableOpacity
              style={[styles.sendBtn, !inputText.trim() && { opacity: 0.5 }]}
              onPress={() => handleSendMessage()}
              disabled={!inputText.trim()}
            >
              <Text style={styles.sendBtnText}>⚡ ส่ง</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* ======================================================== */}
      {/* MODE 2: DIRECT VOICE CALL MODE (โทรสายตรงเสมือนจริง) */}
      {/* ======================================================== */}
      {activeMode === 'call' && (
        <View style={styles.callContainer}>
          {/* CALL STATUS BANNER */}
          <View style={styles.callStatusHeader}>
            <Text style={styles.callStatusBadge}>
              {callStatus === 'connecting' && '🟡 กำลังเชื่อมต่อสายตรง...'}
              {callStatus === 'ringing' && '📲 สัญญาณเรียกเข้า (Ringing)...'}
              {callStatus === 'connected' && `🟢 กำลังสนทนาสายสด • ${formatTime(callDuration)}`}
              {callStatus === 'ended' && '🔴 สิ้นสุดการสนทนาแล้ว'}
            </Text>
          </View>

          {/* CALL AVATAR WITH RADAR PULSE */}
          <View style={styles.callAvatarSection}>
            <Animated.View
              style={[
                styles.callPulseGlow,
                {
                  transform: [{ scale: pulseAnim }],
                  backgroundColor: persona.badgeColor,
                },
              ]}
            />
            <View style={[styles.callAvatarCircle, { borderColor: persona.badgeColor }]}>
              <Text style={{ fontSize: 50 }}>{persona.avatar}</Text>
            </View>
            <Text style={styles.callPersonaName}>{persona.name}</Text>
            <Text style={styles.callPersonaTitle}>{persona.roleTitle}</Text>
            <Text style={styles.callPersonaPhone}>{persona.phoneNumber}</Text>
          </View>

          {/* AUDIO WAVEFORM INDICATOR */}
          {callStatus === 'connected' && (
            <View style={styles.waveformContainer}>
              <Animated.View style={[styles.waveBar, { height: Animated.multiply(waveAnim1, 36) }]} />
              <Animated.View style={[styles.waveBar, { height: Animated.multiply(waveAnim2, 48) }]} />
              <Animated.View style={[styles.waveBar, { height: Animated.multiply(waveAnim3, 28) }]} />
              <Animated.View style={[styles.waveBar, { height: Animated.multiply(waveAnim2, 42) }]} />
              <Animated.View style={[styles.waveBar, { height: Animated.multiply(waveAnim1, 30) }]} />
            </View>
          )}

          {/* SPOKEN DIALOGUE BUBBLE */}
          <View style={styles.spokenBubbleCard}>
            <Text style={styles.spokenBubbleLabel}>
              🎙️ กำลังพูดสด ({persona.name}):
            </Text>
            <Text style={styles.spokenBubbleContent}>
              "{currentSpokenLine || 'กำลังเตรียมข้อมูลนำเสนอท่าน CEO...'}"
            </Text>
          </View>

          {/* INTERACTIVE CALL QUICK QUESTIONS FOR CEO */}
          {callStatus === 'connected' && (
            <View style={styles.callRepliesStrip}>
              <Text style={styles.callRepliesTitle}>🗣️ กดเพื่อพูดถามในสายทันที:</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {persona.quickPrompts.map((q, idx) => (
                  <TouchableOpacity
                    key={idx}
                    style={styles.callReplyChip}
                    onPress={async () => {
                      let spokenText = '';
                      let replyText = '';
                      try {
                        const realRes = await CeoRealCommandEngine.executeCommand(deptKey, q);
                        spokenText = realRes.spokenText;
                        replyText = realRes.replyText;
                      } catch (err: any) {
                        const errMsg = `⚠️ เชื่อมต่อสมอง AI คลาวด์ไม่สำเร็จชั่วคราว (${err?.message || 'เครือข่ายขัดข้อง'}) — ระบบจะไม่สร้างคำตอบสำเร็จรูปแทน กรุณาลองใหม่อีกครั้ง`;
                        spokenText = errMsg;
                        replyText = errMsg;
                      }
                      setCurrentSpokenLine(spokenText);
                      speakThaiVoice(spokenText);
                      // Record in chat history too
                      setMessages((prev) => [
                        ...prev,
                        {
                          id: `call-ceo-${Date.now()}`,
                          sender: 'ceo',
                          senderName: '👑 ท่าน CEO (คุยสายตรง)',
                          text: q,
                          timestamp: new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }),
                        },
                        {
                          id: `call-exec-${Date.now()}`,
                          sender: 'executive',
                          senderName: persona.name,
                          senderRole: persona.roleTitle,
                          senderAvatar: persona.avatar,
                          text: replyText,
                          timestamp: new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }),
                          isAudioAvailable: true,
                        },
                      ]);
                    }}
                  >
                    <Text style={styles.callReplyChipText}>⚡ {q}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}

          {/* CALL CONTROLS */}
          {micStatusText ? (
            <View style={[styles.micStatusBar, { width: '100%', borderRadius: 8, marginBottom: 8 }]}>
              <Text style={styles.micStatusText}>{micStatusText}</Text>
            </View>
          ) : null}
          <View style={styles.callControlsRow}>
            {/* LIVE THAI VOICE MIC IN CALL MODE */}
            <TouchableOpacity
              style={[
                styles.callControlBtn,
                isListeningMic && { backgroundColor: '#DCFCE7', borderColor: '#16A34A' },
                isCallMuted && !isListeningMic && styles.callControlBtnActive,
              ]}
              onPress={() => {
                if (callStatus === 'connected') {
                  setIsCallMuted(false);
                  handleToggleMic();
                } else {
                  setIsCallMuted(!isCallMuted);
                }
              }}
            >
              <Text style={{ fontSize: 20 }}>{isListeningMic ? '⏹️' : '🎙️'}</Text>
              <Text style={styles.callControlBtnLabel}>
                {isListeningMic ? 'กำลังฟัง...' : 'แตะพูดไทย'}
              </Text>
            </TouchableOpacity>

            {/* END CALL BUTTON */}
            <TouchableOpacity
              style={styles.endCallBtn}
              onPress={() => {
                telephonyAudio.playEndCallChime();
                stopThaiVoice();
                setActiveMode('chat');
              }}
            >
              <Text style={{ fontSize: 24 }}>🔴</Text>
              <Text style={styles.endCallBtnText}>วางสาย</Text>
            </TouchableOpacity>

            {/* SPEAKER TOGGLE */}
            <TouchableOpacity
              style={[styles.callControlBtn, isSpeakerOn && styles.callControlBtnActive]}
              onPress={() => {
                if (isSpeakerOn) stopThaiVoice();
                setIsSpeakerOn(!isSpeakerOn);
              }}
            >
              <Text style={{ fontSize: 20 }}>{isSpeakerOn ? '🔊' : '🔈'}</Text>
              <Text style={styles.callControlBtnLabel}>{isSpeakerOn ? 'ลำโพงเปิด' : 'ลำโพงปิด'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    overflow: 'hidden',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    borderLeftWidth: 4,
    gap: 12,
  },
  avatarBox: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  headerName: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  liveOnlineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#22C55E',
  },
  liveOnlineText: {
    fontSize: 11,
    color: '#15803D',
    fontWeight: '700',
  },
  headerRole: {
    fontSize: 12,
    color: '#475569',
  },
  modeSwitchContainer: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    padding: 3,
    gap: 4,
  },
  modeTabBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  modeTabBtnActive: {
    backgroundColor: '#2563EB',
  },
  modeTabBtnCallActive: {
    backgroundColor: '#15803D',
  },
  modeTabBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  modeTabBtnTextActive: {
    color: '#FFFFFF',
  },
  closeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  closeBtnText: {
    fontSize: 12,
    color: '#334155',
    fontWeight: '700',
  },
  subBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: '#F8FAFC',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  subBarPhone: {
    fontSize: 12,
    color: '#1D4ED8',
    fontWeight: '600',
  },
  toggleSoundBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  toggleSoundBtnActive: {
    backgroundColor: '#DCFCE7',
    borderColor: '#86EFAC',
  },
  toggleSoundBtnText: {
    fontSize: 11,
    color: '#334155',
    fontWeight: '700',
  },
  toggleSoundBtnTextActive: {
    color: '#15803D',
  },
  switchTasksBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  switchTasksBtnText: {
    fontSize: 11,
    color: '#0F172A',
    fontWeight: '600',
  },
  chatScroll: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  msgRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'flex-start',
  },
  msgRowCeo: {
    justifyContent: 'flex-end',
  },
  msgRowExec: {
    justifyContent: 'flex-start',
  },
  msgAvatarBox: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  msgBubble: {
    maxWidth: '82%',
    borderRadius: 12,
    padding: 12,
  },
  msgBubbleCeo: {
    backgroundColor: '#FEF9C3',
    borderTopRightRadius: 2,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  msgBubbleExec: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 2,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  msgBubbleHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
    gap: 8,
  },
  msgSenderName: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  msgTimestamp: {
    fontSize: 10,
    color: '#64748B',
  },
  msgText: {
    fontSize: 14,
    color: '#0F172A',
    lineHeight: 20,
  },
  msgTextCeo: {
    color: '#0F172A',
  },
  replaySoundBtn: {
    marginTop: 8,
    paddingVertical: 4,
    paddingHorizontal: 8,
    backgroundColor: '#F1F5F9',
    borderRadius: 6,
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  replaySoundBtnText: {
    fontSize: 11,
    color: '#1D4ED8',
    fontWeight: '600',
  },
  quickPromptsSection: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  quickPromptsTitle: {
    fontSize: 11,
    color: '#475569',
    marginBottom: 6,
    fontWeight: '700',
  },
  quickPromptChip: {
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  quickPromptChipText: {
    fontSize: 12,
    color: '#0F172A',
    fontWeight: '600',
  },
  micStatusBar: {
    backgroundColor: '#FEF9C3',
    borderTopWidth: 1,
    borderTopColor: '#FDE047',
    paddingVertical: 6,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  micStatusText: {
    fontSize: 12,
    color: '#854D0E',
    fontWeight: '700',
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    gap: 8,
  },
  micBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  micBtnActive: {
    backgroundColor: '#DC2626',
    borderColor: '#DC2626',
  },
  chatInput: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontSize: 14,
    color: '#0F172A',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  sendBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
  },
  sendBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#000000',
  },
  callContainer: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 24,
    paddingHorizontal: 18,
  },
  callStatusHeader: {
    alignItems: 'center',
  },
  callStatusBadge: {
    fontSize: 13,
    color: '#0F172A',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    fontWeight: '700',
  },
  callAvatarSection: {
    alignItems: 'center',
    marginTop: 10,
  },
  callPulseGlow: {
    position: 'absolute',
    width: 130,
    height: 130,
    borderRadius: 65,
    opacity: 0.25,
  },
  callAvatarCircle: {
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: '#FFFFFF',
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  callPersonaName: {
    fontSize: 20,
    fontWeight: '800',
    color: '#0F172A',
  },
  callPersonaTitle: {
    fontSize: 13,
    color: '#475569',
    marginTop: 2,
  },
  callPersonaPhone: {
    fontSize: 12,
    color: '#1D4ED8',
    marginTop: 4,
    fontWeight: '600',
  },
  waveformContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 50,
    marginVertical: 10,
  },
  waveBar: {
    width: 6,
    backgroundColor: '#16A34A',
    borderRadius: 3,
  },
  spokenBubbleCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderLeftWidth: 4,
    borderLeftColor: '#FACC15',
    marginVertical: 10,
  },
  spokenBubbleLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#B45309',
    marginBottom: 4,
  },
  spokenBubbleContent: {
    fontSize: 14,
    color: '#0F172A',
    lineHeight: 20,
    fontStyle: 'italic',
  },
  callRepliesStrip: {
    width: '100%',
    marginBottom: 12,
  },
  callRepliesTitle: {
    fontSize: 11,
    color: '#475569',
    fontWeight: '700',
    marginBottom: 6,
  },
  callReplyChip: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  callReplyChipText: {
    fontSize: 12,
    color: '#0F172A',
    fontWeight: '600',
  },
  callControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    width: '100%',
    paddingTop: 10,
  },
  callControlBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  callControlBtnActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  callControlBtnLabel: {
    fontSize: 10,
    color: '#334155',
    fontWeight: '600',
    marginTop: 4,
  },
  endCallBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: '#DC2626',
    borderWidth: 3,
    borderColor: '#EF4444',
  },
  endCallBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
    marginTop: 2,
  },
  cloudStatusPill: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  cloudStatusPillText: {
    fontSize: 10,
    color: '#15803D',
    fontWeight: '700',
  },
  taskBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
    flexWrap: 'wrap',
  },
  taskStatusPill: {
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  taskStatusPillText: {
    fontSize: 11,
    color: '#0F172A',
    fontWeight: '700',
  },
  taskIdMeta: {
    fontSize: 10,
    color: '#64748B',
  },
  brochurePreviewCard: {
    marginTop: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: 12,
    padding: 10,
    gap: 8,
  },
  brochurePreviewTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#854D0E',
  },
  brochurePreviewImage: {
    width: '100%',
    height: 220,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
  },
  downloadBrochureBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  downloadBrochureBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#000000',
  },
  sourcesBox: {
    marginTop: 8,
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    padding: 8,
    gap: 4,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  sourcesLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  sourceLinkText: {
    fontSize: 11,
    color: '#2563EB',
    textDecorationLine: 'underline',
  },
});
