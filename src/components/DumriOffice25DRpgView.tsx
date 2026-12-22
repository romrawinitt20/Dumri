import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  View,
  Text,
  Image,
  TouchableOpacity,
  TextInput,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  AppState,
  Platform,
  Pressable,
  ActivityIndicator,
} from 'react-native';
import type { DepartmentKey, ProductionLiveCounts } from '../services/dailyWorkReportService';
import {
  speakThaiVoice,
  stopThaiVoice,
} from '../services/executiveVoiceChatService';
import {
  invokeDumriAutonomousHQ,
  invokeDumriAutonomousHQDetailed,
} from '../services/cloudAutonomousClient';
import { supabase } from '../lib/supabase';
import { CompactSelectDropdown } from './CompactSelectDropdown';
import { makeFontStyle } from '../theme/typography';
import {
  OFFICE_ROOMS,
  MEETING_SEATS,
  OFFICE_CHARACTERS,
  OFFICE_CHARACTER_MAP,
  ALL_EXECUTIVE_ORDER,
  createInitialOfficeRuntime,
  detectOfficeCommand,
  resolveExecutiveTargets,
  formatCharacterDisplayName,
  allocateCeoGuestSeat,
  buildOfficePath,
  advanceCharacterStep,
  evaluateDepartmentRealityState,
  selectNextIdleStudyDept,
  findRealCrossDeptWalk,
  type OfficeCharacterId,
  type OfficeCharacterProfile,
  type OfficeCharacterRuntime,
  type OfficeRoomKey,
  type FacingDirection,
  type DepartmentRealWorkloadMap,
  type DepartmentRealityDecision,
} from '../utils/dumriOfficeEngine';

const OFFICE_25D_STAGE = require('../assets/dumri-hq-office-25d.jpg');

export interface DumriOffice25DRpgViewProps {
  liveCounts?: ProductionLiveCounts | null;
  pendingEscalations?: Partial<Record<DepartmentKey, number>>;
  onOpenDepartmentDetail?: (dept: DepartmentKey) => void;
}

interface SpeechBubbleState {
  text: string;
  until: number;
}

interface EmoteState {
  symbol: string;
  until: number;
}

interface RagnarokChatEntry {
  id: string;
  charId: OfficeCharacterId | 'sys';
  name: string;
  color: string;
  text: string;
  category: 'normal' | 'meeting' | 'collab';
  time: string;
  actionsBadge?: string[];
}

function nowClock(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function summarizeForOverheadBubble(text: string): string {
  const clean = (text || '')
    .replace(/\s+/g, ' ')
    .replace(/[*_`#]/g, '')
    .trim();
  if (clean.length <= 76) return clean;
  return `${clean.slice(0, 74).trim()}…`;
}

/**
 * Pure React Native 2.5D Outlined Chibi Pixel-Art Character Sprite
 * Styled directly after d:\Anti\src\assets\dumri-hq-office.jpg — renders cleanly on Web, Android, and iOS.
 */
function PixelExecutiveSprite({
  profile,
  runtime,
  stageWidth,
  nowMs,
  selected,
  pendingCount,
  reality,
  bubble,
  emote,
  onPress,
}: {
  profile: OfficeCharacterProfile;
  runtime: OfficeCharacterRuntime;
  stageWidth: number;
  nowMs: number;
  selected: boolean;
  pendingCount: number;
  reality?: DepartmentRealityDecision;
  bubble?: SpeechBubbleState;
  emote?: EmoteState;
  onPress: () => void;
}) {
  // Responsive proportional scale + 2.5D depth foreshortening (top row smaller, bottom row slightly larger)
  const baseScale = Math.max(0.52, Math.min(stageWidth / 760, 1.15));
  const depthFactor = 0.84 + (runtime.y / 100) * 0.24;
  const s = baseScale * depthFactor;

  const isWalking = runtime.state === 'walking';
  const bob = isWalking
    ? Math.abs(Math.sin(runtime.walkFrame * 0.55)) * 4.5 * s
    : runtime.state === 'working'
    ? Math.sin(nowMs / 280 + runtime.x) * 1.0 * s
    : runtime.state === 'studying'
    ? Math.sin(nowMs / 650 + runtime.x) * 0.45 * s
    : 0;
  const legSwing = isWalking ? Math.sin(runtime.walkFrame * 0.55) * 3.8 * s : 0;
  const armSwing = isWalking
    ? -legSwing * 0.7
    : runtime.state === 'working'
    ? Math.sin(nowMs / 160 + runtime.x) * 1.4 * s
    : runtime.state === 'studying'
    ? Math.sin(nowMs / 500 + runtime.x) * 0.6 * s
    : 0;
  const blinkSeed = profile.id.charCodeAt(0) * 521;
  const isBlinking = (nowMs + blinkSeed) % 3800 < 130;
  const isSpeaking = Boolean(bubble && nowMs < bubble.until);
  const mouthOpen = isSpeaking && Math.floor(nowMs / 160) % 2 === 0;
  const eyeShift = runtime.facing === 'left' ? -2.5 * s : runtime.facing === 'right' ? 2.5 * s : 0;

  const OL = '#1A1A2E';
  const olW = Math.max(1.2, 1.9 * s);

  // Clamp bubble horizontally so characters near left/right walls never clip off-screen
  const bubbleShiftX = runtime.x < 16 ? 48 * s : runtime.x > 84 ? -48 * s : 0;
  const bubbleMaxW = Math.max(136, Math.min(220, Math.round(stageWidth * 0.34)));

  return (
    <View
      style={[
        spriteStyles.anchor,
        {
          left: `${runtime.x}%`,
          top: `${runtime.y}%`,
          zIndex: Math.round(runtime.y * 10) + (isSpeaking ? 2000 : 0),
        },
      ]}
      pointerEvents="box-none"
    >
      {/* Ragnarok Online Translucent Overhead Speech Bubble */}
      {isSpeaking && bubble && (
        <View
          pointerEvents="none"
          style={[
            spriteStyles.roBubble,
            {
              bottom: Math.round(54 * s),
              maxWidth: bubbleMaxW,
              transform: [{ translateX: bubbleShiftX }],
              borderColor: profile.id === 'ceo' ? '#FACC15' : 'rgba(241, 245, 249, 0.92)',
              borderWidth: profile.id === 'ceo' ? 1.8 : 1.2,
            },
          ]}
        >
          <Text
            style={[
              spriteStyles.roBubbleText,
              { color: profile.id === 'ceo' ? '#FEF08A' : '#FFFFFF' },
            ]}
            numberOfLines={3}
          >
            <Text style={{ color: profile.color, ...makeFontStyle('800') }}>{profile.short}: </Text>
            {bubble.text}
          </Text>
          <View
            style={[
              spriteStyles.roBubbleTail,
              {
                borderTopColor: profile.id === 'ceo' ? '#FACC15' : 'rgba(9, 15, 29, 0.94)',
                transform: [{ translateX: -bubbleShiftX * 0.45 }],
              },
            ]}
          />
        </View>
      )}

      {/* Bouncing Ragnarok Emote Balloon */}
      {emote && nowMs < emote.until && (
        <View
          pointerEvents="none"
          style={[
            spriteStyles.emoteBox,
            {
              bottom: Math.round((56 + Math.abs(Math.sin(nowMs / 150)) * 5) * s),
            },
          ]}
        >
          <Text
            style={[
              spriteStyles.emoteText,
              { color: emote.symbol === '!' ? '#DC2626' : '#0F172A' },
            ]}
          >
            {emote.symbol}
          </Text>
        </View>
      )}

      {/* Pending Approval Alert Dot */}
      {pendingCount > 0 && !(emote && nowMs < emote.until) && (
        <View
          pointerEvents="none"
          style={[
            spriteStyles.pendingBadge,
            { bottom: Math.round(54 * s), left: Math.round(10 * s) },
          ]}
        >
          <Text style={spriteStyles.pendingBadgeText}>{pendingCount}</Text>
        </View>
      )}

      {/* Clickable 2.5D Chibi Sprite Body */}
      <Pressable
        onPress={onPress}
        hitSlop={10}
        accessibilityLabel={formatCharacterDisplayName(profile)}
        style={{ alignItems: 'center', justifyContent: 'flex-end' }}
      >
        {/* Floor Contact Shadow & Selected Golden Ring */}
        <View
          style={{
            position: 'absolute',
            bottom: -Math.round(3 * s),
            width: Math.round((selected ? 34 : 28) * s),
            height: Math.round((selected ? 13 : 10) * s),
            borderRadius: 999,
            backgroundColor: 'rgba(11, 25, 44, 0.34)',
            borderWidth: selected ? 2 : 0,
            borderColor: '#FACC15',
          }}
        />

        <View
          style={{
            alignItems: 'center',
            transform: [{ translateY: -bob }],
          }}
        >
          {/* CEO 24K Gold Crown */}
          {profile.crown && (
            <View
              style={{
                width: Math.round(18 * s),
                height: Math.round(8 * s),
                backgroundColor: '#FACC15',
                borderWidth: Math.max(1, 1.4 * s),
                borderColor: OL,
                borderTopLeftRadius: Math.round(4 * s),
                borderTopRightRadius: Math.round(4 * s),
                marginBottom: -Math.round(2 * s),
                zIndex: 5,
                flexDirection: 'row',
                justifyContent: 'space-around',
                alignItems: 'center',
              }}
            >
              <View style={{ width: Math.round(2.5 * s), height: Math.round(2.5 * s), borderRadius: 9, backgroundColor: '#FEF9C3' }} />
              <View style={{ width: Math.round(3 * s), height: Math.round(3 * s), borderRadius: 9, backgroundColor: '#FFFFFF' }} />
              <View style={{ width: Math.round(2.5 * s), height: Math.round(2.5 * s), borderRadius: 9, backgroundColor: '#FEF9C3' }} />
            </View>
          )}

          {/* Chibi Head + Hair + Face */}
          <View style={{ position: 'relative', alignItems: 'center', zIndex: 4 }}>
            {/* Back Hair for Female Executives */}
            {profile.isFemale && (
              <View
                style={{
                  position: 'absolute',
                  top: Math.round(2 * s),
                  width: Math.round(31 * s),
                  height: Math.round(23 * s),
                  borderRadius: Math.round(8 * s),
                  backgroundColor: profile.hair,
                  borderWidth: olW,
                  borderColor: OL,
                }}
              />
            )}

            {/* Head Base */}
            <View
              style={{
                width: Math.round(26 * s),
                height: Math.round(23 * s),
                borderRadius: Math.round(9 * s),
                backgroundColor: profile.skin,
                borderWidth: olW,
                borderColor: OL,
                overflow: 'hidden',
                alignItems: 'center',
              }}
            >
              {/* Top Hair + Highlight Strip */}
              <View
                style={{
                  width: '100%',
                  height: Math.round(8.5 * s),
                  backgroundColor: profile.hair,
                  borderBottomWidth: Math.max(1, 1.2 * s),
                  borderBottomColor: OL,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <View
                  style={{
                    width: '56%',
                    height: Math.round(2.4 * s),
                    borderRadius: 9,
                    backgroundColor: profile.hairHi,
                  }}
                />
              </View>

              {/* Face Features (hidden if facing strictly up) */}
              {runtime.facing !== 'up' && (
                <View
                  style={{
                    flex: 1,
                    width: '100%',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transform: [{ translateX: eyeShift }],
                  }}
                >
                  {/* Eyes Row */}
                  <View style={{ flexDirection: 'row', gap: Math.round(5.5 * s), alignItems: 'center' }}>
                    {[0, 1].map((eyeIdx) => (
                      <View
                        key={eyeIdx}
                        style={{
                          width: Math.round((profile.glasses ? 6.5 : 4.2) * s),
                          height: Math.round((isBlinking ? 1.8 : profile.glasses ? 6.5 : 5) * s),
                          borderRadius: Math.round(2 * s),
                          backgroundColor: profile.glasses ? 'rgba(255,255,255,0.28)' : '#111827',
                          borderWidth: profile.glasses ? Math.max(1, 1.3 * s) : 0,
                          borderColor: '#1E293B',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {profile.glasses && !isBlinking && (
                          <View
                            style={{
                              width: Math.round(3 * s),
                              height: Math.round(3.6 * s),
                              borderRadius: 2,
                              backgroundColor: '#111827',
                            }}
                          />
                        )}
                        {!isBlinking && !profile.glasses && (
                          <View
                            style={{
                              position: 'absolute',
                              top: Math.round(0.8 * s),
                              left: Math.round(0.8 * s),
                              width: Math.round(1.6 * s),
                              height: Math.round(1.6 * s),
                              borderRadius: 9,
                              backgroundColor: '#FFFFFF',
                            }}
                          />
                        )}
                      </View>
                    ))}
                  </View>

                  {/* Rosy Cheeks & Mouth */}
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: Math.round(3.5 * s),
                      marginTop: Math.round(1.5 * s),
                    }}
                  >
                    <View
                      style={{
                        width: Math.round(3.5 * s),
                        height: Math.round(2 * s),
                        borderRadius: 9,
                        backgroundColor: 'rgba(244, 114, 182, 0.5)',
                      }}
                    />
                    <View
                      style={{
                        width: Math.round((mouthOpen ? 4 : 4.5) * s),
                        height: Math.round((mouthOpen ? 3.2 : 1.5) * s),
                        borderRadius: 9,
                        backgroundColor: mouthOpen ? '#991B1B' : '#7C2D12',
                      }}
                    />
                    <View
                      style={{
                        width: Math.round(3.5 * s),
                        height: Math.round(2 * s),
                        borderRadius: 9,
                        backgroundColor: 'rgba(244, 114, 182, 0.5)',
                      }}
                    />
                  </View>
                </View>
              )}
            </View>

            {/* CX Headset Mic */}
            {profile.headset && (
              <View
                style={{
                  position: 'absolute',
                  right: -Math.round(2.5 * s),
                  top: Math.round(10 * s),
                  width: Math.round(4 * s),
                  height: Math.round(6.5 * s),
                  borderRadius: 3,
                  backgroundColor: '#1E293B',
                  borderWidth: 1,
                  borderColor: '#FACC15',
                }}
              />
            )}
          </View>

          {/* Torso & Arms */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-start',
              marginTop: -Math.round(2.5 * s),
              zIndex: 3,
            }}
          >
            {/* Left Arm */}
            <View
              style={{
                width: Math.round(5.5 * s),
                height: Math.round(12 * s),
                borderRadius: Math.round(3 * s),
                backgroundColor: profile.outfit,
                borderWidth: olW,
                borderColor: OL,
                marginRight: -Math.round(2 * s),
                transform: [{ translateY: armSwing }],
              }}
            />

            {/* Suit / Hoodie / Jacket Torso */}
            <View
              style={{
                width: Math.round(22 * s),
                height: Math.round(17 * s),
                borderRadius: Math.round(5.5 * s),
                backgroundColor: profile.outfit,
                borderWidth: olW,
                borderColor: OL,
                alignItems: 'center',
                overflow: 'hidden',
              }}
            >
              {/* Inner collar & tie */}
              <View
                style={{
                  width: Math.round(7.5 * s),
                  height: Math.round(7 * s),
                  backgroundColor: profile.inner,
                  borderBottomLeftRadius: Math.round(4 * s),
                  borderBottomRightRadius: Math.round(4 * s),
                  alignItems: 'center',
                }}
              >
                {profile.tie && (
                  <View
                    style={{
                      width: Math.round(3.2 * s),
                      height: Math.round(11 * s),
                      borderRadius: 2,
                      backgroundColor: profile.tie,
                    }}
                  />
                )}
              </View>
              {/* CTO hoodie gold dot */}
              {profile.hoodie && (
                <View
                  style={{
                    position: 'absolute',
                    right: Math.round(3 * s),
                    top: Math.round(5 * s),
                    width: Math.round(3.5 * s),
                    height: Math.round(3.5 * s),
                    borderRadius: 9,
                    backgroundColor: '#FACC15',
                  }}
                />
              )}
              {/* COO jacket dark racing side bands */}
              {profile.jacket && (
                <>
                  <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: Math.round(3.5 * s), backgroundColor: '#1E293B' }} />
                  <View style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: Math.round(3.5 * s), backgroundColor: '#1E293B' }} />
                </>
              )}
            </View>

            {/* Right Arm */}
            <View
              style={{
                width: Math.round(5.5 * s),
                height: Math.round(12 * s),
                borderRadius: Math.round(3 * s),
                backgroundColor: profile.outfit,
                borderWidth: olW,
                borderColor: OL,
                marginLeft: -Math.round(2 * s),
                transform: [{ translateY: -armSwing }],
              }}
            />
          </View>

          {/* Shoes / Feet */}
          <View
            style={{
              flexDirection: 'row',
              gap: Math.round(3 * s),
              marginTop: -Math.round(2 * s),
              zIndex: 2,
            }}
          >
            <View
              style={{
                width: Math.round(6.5 * s),
                height: Math.round((runtime.seated ? 4.5 : 7.5) * s),
                borderRadius: Math.round(2.5 * s),
                backgroundColor: '#0F172A',
                borderWidth: Math.max(1, 1.4 * s),
                borderColor: OL,
                transform: [{ translateY: legSwing }],
              }}
            />
            <View
              style={{
                width: Math.round(6.5 * s),
                height: Math.round((runtime.seated ? 4.5 : 7.5) * s),
                borderRadius: Math.round(2.5 * s),
                backgroundColor: '#0F172A',
                borderWidth: Math.max(1, 1.4 * s),
                borderColor: OL,
                transform: [{ translateY: -legSwing }],
              }}
            />
          </View>
        </View>

        {/* Ragnarok Nameplate Pill */}
        <View
          style={[
            spriteStyles.namePill,
            {
              marginTop: Math.round(2 * s),
              borderColor:
                profile.id === 'ceo'
                  ? '#FACC15'
                  : reality?.mode === 'real_work'
                  ? '#10B981'
                  : 'rgba(148,163,184,0.45)',
            },
          ]}
        >
          <Text
            style={[
              spriteStyles.namePillText,
              {
                color: profile.color,
                fontSize: Math.max(8, Math.round(9.5 * baseScale)),
              },
            ]}
            numberOfLines={1}
          >
            {formatCharacterDisplayName(profile)}
          </Text>
        </View>
        {profile.id !== 'ceo' && reality && (
          <View
            style={[
              spriteStyles.realityStatusPill,
              reality.mode === 'real_work'
                ? spriteStyles.realityStatusWork
                : spriteStyles.realityStatusStudy,
            ]}
          >
            <Text
              style={[
                spriteStyles.realityStatusText,
                { fontSize: Math.max(7, Math.round(7.8 * baseScale)) },
              ]}
              numberOfLines={1}
            >
              {reality.mode === 'real_work'
                ? '⚡ งานจริง'
                : `📚 ศึกษา (${reality.studyCount})`}
            </Text>
          </View>
        )}
      </Pressable>
    </View>
  );
}

export function DumriOffice25DRpgView({
  liveCounts,
  pendingEscalations,
  onOpenDepartmentDetail,
}: DumriOffice25DRpgViewProps) {
  const { width: windowWidth } = useWindowDimensions();
  const isWide = windowWidth >= 880;

  const [stageWidth, setStageWidth] = useState<number>(isWide ? 620 : Math.max(320, windowWidth - 28));
  const stageHeight = Math.round(stageWidth * (9 / 16));

  const [officeMode, setOfficeMode] = useState<'normal' | 'meeting'>('normal');
  const [selectedTarget, setSelectedTarget] = useState<'auto' | DepartmentKey>('auto');
  const [activeChatTab, setActiveChatTab] = useState<'all' | 'meeting' | 'collab'>('all');
  const [voiceOn, setVoiceOn] = useState<boolean>(false);
  const [chatInput, setChatInput] = useState<string>('');
  const [isReplying, setIsReplying] = useState<boolean>(false);
  const [isStudyingOnline, setIsStudyingOnline] = useState<boolean>(false);
  const [realWorkload, setRealWorkload] = useState<Partial<DepartmentRealWorkloadMap>>({});
  const [chatLog, setChatLog] = useState<RagnarokChatEntry[]>([
    {
      id: 'welcome-init',
      charId: 'sys',
      name: 'ระบบ HQ',
      color: '#86EFAC',
      text: 'โหมดทำงานตามจริง 100%: ไม่มีงานก็คือไม่มีงาน • เมื่อมีงานจริงขึ้นระบบตัวละครจึงจะทำงานทันที • ช่วงว่างงานแต่ละฝ่ายจะศึกษาข้อมูลเจ้าใหญ่ออนไลน์เพื่อเพิ่มความสามารถครับ',
      category: 'normal',
      time: nowClock(),
    },
  ]);

  // Mutable simulation refs for silky 30fps updates without stale closures
  const charsRef = useRef<Record<OfficeCharacterId, OfficeCharacterRuntime>>(createInitialOfficeRuntime());
  const bubblesRef = useRef<Partial<Record<OfficeCharacterId, SpeechBubbleState>>>({});
  const emotesRef = useRef<Partial<Record<OfficeCharacterId, EmoteState>>>({});
  const arrivalCbRef = useRef<Partial<Record<OfficeCharacterId, () => void>>>({});
  const ceoGuestSlotsRef = useRef<Partial<Record<DepartmentKey, number>>>({});
  const guestReturnTimersRef = useRef<Partial<Record<DepartmentKey, ReturnType<typeof setTimeout>>>>({});
  const officeModeRef = useRef<'normal' | 'meeting'>('normal');
  const isCollabRunningRef = useRef<boolean>(false);
  const isStudyingRef = useRef<boolean>(false);
  const lastStudiedDeptRef = useRef<DepartmentKey | null>(null);
  const authErrorNotifiedRef = useRef<boolean>(false);
  const realWorkloadRef = useRef<Partial<DepartmentRealWorkloadMap>>({});
  const handledHandoffKeysRef = useRef<Set<string>>(new Set());
  const isReplyingRef = useRef<boolean>(false);
  const activeSequenceIdRef = useRef<number>(0);
  const chatHistoryRef = useRef<Array<{ sender: string; text: string }>>([]);
  const alreadySpokenRef = useRef<DepartmentKey[]>([]);
  const isAppActiveRef = useRef<boolean>(true);
  const voiceOnRef = useRef<boolean>(voiceOn);
  voiceOnRef.current = voiceOn;

  const realityMap = evaluateDepartmentRealityState(realWorkload);

  const [renderTick, setRenderTick] = useState<number>(0);
  const chatScrollRef = useRef<any>(null);

  const appendLog = useCallback(
    (
      charId: OfficeCharacterId | 'sys',
      text: string,
      category: 'normal' | 'meeting' | 'collab',
      actionsBadge?: string[]
    ) => {
      const profile = charId === 'sys' ? null : OFFICE_CHARACTER_MAP[charId];
      const displayName = profile ? formatCharacterDisplayName(profile) : 'ระบบ HQ';
      if (charId !== 'sys') {
        chatHistoryRef.current = [
          ...chatHistoryRef.current.slice(-15),
          { sender: displayName, text: text.slice(0, 320) },
        ];
      }
      setChatLog((prev) => [
        ...prev.slice(-79),
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          charId,
          name: displayName,
          color: profile ? profile.color : '#86EFAC',
          text,
          category,
          time: nowClock(),
          actionsBadge: actionsBadge && actionsBadge.length > 0 ? actionsBadge : undefined,
        },
      ]);
      setTimeout(() => {
        chatScrollRef.current?.scrollToEnd({ animated: true });
      }, 60);
    },
    []
  );

  const showBubbleAndLog = useCallback(
    (
      charId: OfficeCharacterId,
      fullText: string,
      category: 'normal' | 'meeting' | 'collab' = 'normal',
      durationMs = 5600,
      actionsBadge?: string[]
    ) => {
      bubblesRef.current[charId] = {
        text: summarizeForOverheadBubble(fullText),
        until: Date.now() + durationMs,
      };
      appendLog(charId, fullText, category, actionsBadge);
    },
    [appendLog]
  );

  const triggerEmote = useCallback((charId: OfficeCharacterId, symbol: string, durationMs = 1700) => {
    emotesRef.current[charId] = { symbol, until: Date.now() + durationMs };
  }, []);

  const walkCharacterTo = useCallback(
    (
      charId: OfficeCharacterId,
      targetRoom: OfficeRoomKey,
      dest: { x: number; y: number; face: FacingDirection; seated: boolean },
      arrivalState: 'working' | 'studying' | 'talking' | 'meeting',
      onArrive?: () => void
    ) => {
      const ch = charsRef.current[charId];
      if (!ch) return;
      const waypoints = buildOfficePath(ch.currentRoom, { x: ch.x, y: ch.y }, targetRoom, dest);
      ch.path = waypoints;
      ch.targetRoom = targetRoom;
      ch.state = 'walking';
      ch.seated = false;
      ch.arrivalFacing = dest.face;
      ch.arrivalSeated = dest.seated;
      ch.arrivalState = arrivalState;
      arrivalCbRef.current[charId] = onArrive;
    },
    []
  );

  const sendBackToOwnDesk = useCallback(
    (charId: OfficeCharacterId) => {
      if (charId !== 'ceo') {
        delete ceoGuestSlotsRef.current[charId];
        const t = guestReturnTimersRef.current[charId];
        if (t) {
          clearTimeout(t);
          delete guestReturnTimersRef.current[charId];
        }
      }
      const seat = OFFICE_ROOMS[charId].seat;
      const idleDeskState: 'working' | 'studying' =
        charId !== 'ceo' && !realWorkloadRef.current[charId]?.hasRealWork ? 'studying' : 'working';
      walkCharacterTo(charId, charId, seat, idleDeskState);
    },
    [walkCharacterTo]
  );

  // Call executive INTO CEO's glass office to sit on a guest chair facing CEO
  const summonExecutiveToCeoRoom = useCallback(
    (execId: DepartmentKey, onSeated?: () => void) => {
      const prevTimer = guestReturnTimersRef.current[execId];
      if (prevTimer) {
        clearTimeout(prevTimer);
        delete guestReturnTimersRef.current[execId];
      }

      const guestSeat = allocateCeoGuestSeat(ceoGuestSlotsRef.current, execId);
      ceoGuestSlotsRef.current[execId] = guestSeat.slotIndex;

      // Ensure CEO is seated behind CEO desk inside the glass office
      const ceo = charsRef.current.ceo;
      if (ceo.currentRoom !== 'ceo' || !ceo.seated) {
        walkCharacterTo('ceo', 'ceo', OFFICE_ROOMS.ceo.seat, 'working');
      } else {
        ceo.facing = 'down';
      }

      const exec = charsRef.current[execId];
      if (exec.currentRoom === 'ceo' && exec.seated && exec.path.length === 0) {
        exec.facing = 'up';
        exec.state = 'talking';
        onSeated?.();
      } else {
        triggerEmote(execId, '!', 1400);
        walkCharacterTo(execId, 'ceo', guestSeat, 'talking', () => {
          onSeated?.();
        });
      }

      // Auto-return to own office after 22 seconds of quiet so office stays lively
      guestReturnTimersRef.current[execId] = setTimeout(() => {
        if (officeModeRef.current === 'normal' && charsRef.current[execId].currentRoom === 'ceo') {
          sendBackToOwnDesk(execId);
        }
      }, 22000);
    },
    [sendBackToOwnDesk, triggerEmote, walkCharacterTo]
  );

  // Founder Rule #52: Cross-room walk ONLY runs when a real cross-dept task exists in Supabase (NEVER fake walks!)
  const triggerRealCrossDeptWalk = useCallback(
    async (fromDept: DepartmentKey, toDept: DepartmentKey, realTaskTitle: string) => {
      if (officeModeRef.current === 'meeting' || isCollabRunningRef.current || isReplyingRef.current) return;
      if (charsRef.current[fromDept].currentRoom === 'ceo' || charsRef.current[toDept].currentRoom === 'ceo') return;

      isCollabRunningRef.current = true;
      const guestProfile = OFFICE_CHARACTER_MAP[fromDept];
      const hostProfile = OFFICE_CHARACTER_MAP[toDept];
      const hostRoom = OFFICE_ROOMS[toDept];

      triggerEmote(fromDept, '⚡', 1500);
      appendLog(
        'sys',
        `⚡ งานจริงข้ามแผนก: ${formatCharacterDisplayName(guestProfile)} เดินไปส่งต่องาน "${realTaskTitle}" ที่ห้อง ${formatCharacterDisplayName(hostProfile)}`,
        'collab'
      );

      const liveHuddlePromise = invokeDumriAutonomousHQ<{
        ok?: boolean;
        hasRealWork?: boolean;
        ask?: string;
        reply?: string;
      }>({ action: 'autonomous_collab', fromDept, toDept }, 22000).catch(() => null);

      walkCharacterTo(fromDept, toDept, hostRoom.visit, 'talking', async () => {
        if (officeModeRef.current === 'meeting') {
          isCollabRunningRef.current = false;
          return;
        }
        const guest = charsRef.current[fromDept];
        const host = charsRef.current[toDept];
        guest.facing = guest.x < host.x ? 'right' : 'left';
        host.facing = host.x < guest.x ? 'right' : 'left';

        const res = await liveHuddlePromise;
        if ((officeModeRef.current as 'normal' | 'meeting') === 'meeting') {
          isCollabRunningRef.current = false;
          return;
        }
        if (res?.ok && res.hasRealWork && res.ask && res.reply) {
          showBubbleAndLog(fromDept, res.ask, 'collab', 5200);
          setTimeout(() => {
            if ((officeModeRef.current as 'normal' | 'meeting') === 'meeting') {
              isCollabRunningRef.current = false;
              return;
            }
            showBubbleAndLog(toDept, res.reply!, 'collab', 5600);
            setTimeout(() => {
              isCollabRunningRef.current = false;
              if (officeModeRef.current === 'normal' && charsRef.current[fromDept].currentRoom === toDept) {
                sendBackToOwnDesk(fromDept);
                charsRef.current[toDept].facing = hostRoom.seat.face;
              }
            }, 4000);
          }, 2500);
        } else {
          isCollabRunningRef.current = false;
          if (officeModeRef.current === 'normal') sendBackToOwnDesk(fromDept);
        }
      });
    },
    [appendLog, sendBackToOwnDesk, showBubbleAndLog, triggerEmote, walkCharacterTo]
  );

  // Founder Rule #52: Sync true live operational workload directly from Supabase (zero fake activity!)
  const syncRealSystemState = useCallback(
    async (announceSummary = false) => {
      const detailed = await invokeDumriAutonomousHQDetailed<{
        ok?: boolean;
        realWorkload?: Partial<DepartmentRealWorkloadMap>;
        tasks?: Array<{ id: string; dept_key: DepartmentKey; title: string; status: string }>;
      }>({ action: 'get_hq_state' }, 16000);

      const state = detailed.data;
      if (!detailed.ok || !state?.ok || !state.realWorkload) {
        if (detailed.isAuthError) {
          if (announceSummary || !authErrorNotifiedRef.current) {
            authErrorNotifiedRef.current = true;
            appendLog(
              'sys',
              `🔒 เซสชัน Admin JWT ยังไม่ยืนยันตัวตน (HTTP ${detailed.httpStatus}: ${detailed.error || 'Unauthorized'}) — กรุณาออกจากระบบแล้วล็อกอินด้วยบัญชีแอดมินจริงของคุณใหม่ (ที่หน้า /admin/login) เพื่อเปิดสมอง AI จริงบนคลาวด์ครับ`,
              'collab'
            );
          }
        } else if (announceSummary) {
          appendLog(
            'sys',
            `⚠️ ซิงค์สถานะงานจริงจาก Supabase ไม่สำเร็จชั่วคราว (${detailed.error || 'เครือข่ายขัดข้อง'})`,
            'collab'
          );
        }
        return;
      }

      authErrorNotifiedRef.current = false;

      realWorkloadRef.current = state.realWorkload;
      setRealWorkload(state.realWorkload);
      const evaluated = evaluateDepartmentRealityState(state.realWorkload);

      // Update idle characters' resting state truthfully ('working' ONLY if real work exists, else 'studying')
      for (const dk of ALL_EXECUTIVE_ORDER) {
        const ch = charsRef.current[dk];
        if (ch && ch.currentRoom === dk && ch.path.length === 0) {
          ch.state = evaluated[dk].mode === 'real_work' ? 'working' : 'studying';
        }
      }

      const busyDepts = ALL_EXECUTIVE_ORDER.filter((dk) => evaluated[dk].mode === 'real_work');
      if (announceSummary) {
        if (busyDepts.length === 0) {
          appendLog(
            'sys',
            '📋 ผลตรวจระบบจริง Supabase: ขณะนี้ยังไม่มีงานหน้างานเข้าในระบบ (0 งานจริง) — ทั้ง 6 ฝ่ายอยู่ในโหมด 📚 ศึกษาข้อมูลออนไลน์จากเจ้าใหญ่ครับ',
            'collab'
          );
        } else {
          const detail = busyDepts
            .map((dk) => `${OFFICE_CHARACTER_MAP[dk].short}: ${evaluated[dk].activeSummary}`)
            .join(' | ');
          appendLog('sys', `⚡ ตรวจพบงานจริงในระบบ (${busyDepts.length} ฝ่าย): ${detail}`, 'collab');
        }
      }

      // Trigger a cross-room walk ONLY if a real queued/in_progress cross-department handoff record exists!
      const realWalk = findRealCrossDeptWalk(state.tasks || []);
      if (realWalk && officeModeRef.current === 'normal') {
        const handoffSig = `${realWalk.from}->${realWalk.to}:${realWalk.taskTitle}`;
        if (!handledHandoffKeysRef.current.has(handoffSig)) {
          handledHandoffKeysRef.current.add(handoffSig);
          triggerRealCrossDeptWalk(realWalk.from, realWalk.to, realWalk.taskTitle);
        }
      }
    },
    [appendLog, triggerRealCrossDeptWalk]
  );

  // Founder Rule #52: Real online benchmark study when a department has 0 live operational work!
  const triggerRealOnlineStudy = useCallback(
    async (explicitDept?: DepartmentKey, isManual = false) => {
      if (isStudyingRef.current || isReplyingRef.current) return;
      if (!isManual && officeModeRef.current === 'meeting') return;

      const targetDept =
        explicitDept ||
        selectNextIdleStudyDept(realWorkloadRef.current, lastStudiedDeptRef.current);

      if (!targetDept) {
        if (isManual) {
          appendLog('sys', '⚡ ตอนนี้ทุกฝ่ายกำลังมีงานจริงในระบบครบทั้ง 6 ฝ่าย ไม่มีฝ่ายว่างครับ', 'collab');
        }
        return;
      }

      isStudyingRef.current = true;
      setIsStudyingOnline(true);
      lastStudiedDeptRef.current = targetDept;

      const prof = OFFICE_CHARACTER_MAP[targetDept];
      triggerEmote(targetDept, '📚', 3200);
      bubblesRef.current[targetDept] = {
        text: `ไม่มีงานหน้างาน • กำลังค้นข้อมูลเจ้าใหญ่ออนไลน์…`,
        until: Date.now() + 9000,
      };
      if (isManual) {
        appendLog(
          'sys',
          `📚 ${formatCharacterDisplayName(prof)} กำลังค้นหาข้อมูลออนไลน์จริงเพื่อศึกษามาตรฐานเจ้าใหญ่เพิ่มความสามารถ...`,
          'collab'
        );
      }

      const detailed = await invokeDumriAutonomousHQDetailed<{
        ok?: boolean;
        skippedDailyCap?: boolean;
        message?: string;
        deptKey?: DepartmentKey;
        topic?: string;
        giant?: string;
        summary?: string;
        actionableTakeaways?: string;
        bubbleSummary?: string;
        sources?: Array<{ title: string; url: string }>;
        studyCount?: number;
        error?: string;
      }>({ action: 'self_study_online', deptKey: targetDept, forceManual: isManual }, 32000);
      const res = detailed.data;

      isStudyingRef.current = false;
      setIsStudyingOnline(false);

      if (detailed.ok && res?.ok && res.skippedDailyCap) {
        if (isManual && res.message) {
          appendLog('sys', `ℹ️ ${res.message}`, 'collab');
        }
        return;
      }

      if (detailed.ok && res?.ok && res.topic) {
        const srcCount = Array.isArray(res.sources) ? res.sources.length : 0;
        const firstUrl = res.sources?.[0]?.url;
        const badges = [
          `📚 ศึกษาออนไลน์จริง (${res.giant || 'เจ้าใหญ่'}): ${res.topic}`,
          res.actionableTakeaways ? `แนวทางปรับใช้กับ DUMRI: ${res.actionableTakeaways}` : '',
          srcCount > 0 ? `แหล่งอ้างอิงจริง ${srcCount} ลิงก์${firstUrl ? ` • ${firstUrl.slice(0, 65)}` : ''}` : 'บันทึกลงคลังความรู้ hq_department_learnings แล้ว',
        ].filter(Boolean);

        triggerEmote(targetDept, '💡', 2200);
        showBubbleAndLog(
          targetDept,
          res.bubbleSummary || res.summary || `ศึกษาเรื่อง "${res.topic}" เสร็จและบันทึกเข้าคลังความรู้แล้ว`,
          'collab',
          7200,
          badges
        );

        // Update local realWorkload studyCount immediately
        const prevItem = realWorkloadRef.current[targetDept];
        const nextMap: Partial<DepartmentRealWorkloadMap> = {
          ...realWorkloadRef.current,
          [targetDept]: {
            hasRealWork: prevItem?.hasRealWork ?? false,
            realWorkItems: prevItem?.realWorkItems ?? [],
            studyCount: res.studyCount ?? (prevItem?.studyCount || 0) + 1,
            latestStudyTopic: res.topic,
          },
        };
        realWorkloadRef.current = nextMap;
        setRealWorkload(nextMap);
      } else if (isManual) {
        const reason = detailed.isAuthError
          ? `HTTP ${detailed.httpStatus} — สิทธิ์ Admin JWT ยังไม่ยืนยันตัวตน กรุณาล็อกอินด้วยบัญชีแอดมินจริงของคุณใหม่`
          : detailed.error || res?.error || 'เชื่อมต่อคลาวด์ไม่สำเร็จชั่วคราว';
        appendLog(
          'sys',
          `⚠️ ${formatCharacterDisplayName(prof)} ค้นข้อมูลออนไลน์ไม่สำเร็จ (${reason})`,
          'collab'
        );
      }
    },
    [appendLog, showBubbleAndLog, triggerEmote]
  );

  // Call full 7-person team meeting around the central oval walnut conference table
  const handleCallMeeting = useCallback(
    (ceoPhrase?: string, silentSummary = false) => {
      officeModeRef.current = 'meeting';
      setOfficeMode('meeting');
      isCollabRunningRef.current = false;
      alreadySpokenRef.current = [];
      ceoGuestSlotsRef.current = {};
      Object.values(guestReturnTimersRef.current).forEach((t) => t && clearTimeout(t));
      guestReturnTimersRef.current = {};

      if (!silentSummary) {
        showBubbleAndLog(
          'ceo',
          ceoPhrase || 'เรียกประชุมด่วนทุกคน! เดินมานั่งที่โต๊ะประชุมกลางโถงครับ',
          'meeting',
          4500
        );
      }
      triggerEmote('ceo', '!', 1600);

      let arrivedCount = 0;
      const total = OFFICE_CHARACTERS.length;

      OFFICE_CHARACTERS.forEach((profile, idx) => {
        if (profile.id !== 'ceo') {
          setTimeout(() => triggerEmote(profile.id, '!', 1400), 100 + idx * 75);
        }
        setTimeout(() => {
          if (officeModeRef.current !== 'meeting') return;
          walkCharacterTo(profile.id, 'meeting', MEETING_SEATS[profile.id], 'meeting', () => {
            arrivedCount += 1;
            if (arrivedCount === total && officeModeRef.current === 'meeting' && !silentSummary) {
              const liveSummary = liveCounts
                ? `พร้อมประชุมครบ 6 ฝ่ายแล้วครับท่าน CEO (ข้อมูลสด: ลูกค้า ${liveCounts.customersCount} • ออเดอร์ ${liveCounts.ordersCount} • ไรเดอร์ ${liveCounts.ridersCount} • ร้าน ${liveCounts.merchantsCount}) สั่ง "รายงานผลแต่ละคน" หรือเรียกชื่อฝ่ายได้เลยครับ`
                : 'ทีมผู้บริหารทั้ง 6 ฝ่ายนั่งประชุมครบแล้ว พร้อมรายงานแยกตามสายงานครับ!';
              appendLog('sys', 'ทีมผู้บริหารครบ 6 ฝ่ายและ CEO นั่งประชุมพร้อมกันที่โต๊ะกลางแล้ว', 'meeting');
              setTimeout(() => {
                if (officeModeRef.current === 'meeting') {
                  showBubbleAndLog('coo', liveSummary, 'meeting', 5200);
                }
              }, 450);
            }
          });
        }, profile.id === 'ceo' ? 140 : 180 + idx * 95);
      });
    },
    [appendLog, liveCounts, showBubbleAndLog, triggerEmote, walkCharacterTo]
  );

  // End meeting and return everyone to their own office (CEO back inside glass room!)
  const handleReturnToWork = useCallback(
    (ceoPhrase?: string) => {
      activeSequenceIdRef.current += 1;
      isReplyingRef.current = false;
      setIsReplying(false);
      officeModeRef.current = 'normal';
      setOfficeMode('normal');
      alreadySpokenRef.current = [];
      ceoGuestSlotsRef.current = {};
      Object.values(guestReturnTimersRef.current).forEach((t) => t && clearTimeout(t));
      guestReturnTimersRef.current = {};

      showBubbleAndLog(
        'ceo',
        ceoPhrase || 'ขอบคุณทุกคน แยกย้ายกลับห้องไปลุยงานต่อได้เลยครับ!',
        'meeting',
        3800
      );

      OFFICE_CHARACTERS.forEach((profile, idx) => {
        setTimeout(() => {
          if (officeModeRef.current !== 'normal') return;
          if (profile.id !== 'ceo') triggerEmote(profile.id, '🎵', 1200);
          sendBackToOwnDesk(profile.id);
        }, 160 + idx * 100);
      });
    },
    [sendBackToOwnDesk, showBubbleAndLog, triggerEmote]
  );

  // CEO sends chat command -> smart multi-agent router (single, multi, round-table all-6, remaining) with shared memory & real Supabase tools!
  const handleCeoSend = useCallback(
    async (rawText: string) => {
      const msg = (rawText || '').trim();
      if (!msg) return;
      setChatInput('');

      const intent = detectOfficeCommand(msg);
      if (intent === 'call_meeting') {
        handleCallMeeting(msg);
        return;
      }
      if (intent === 'end_meeting') {
        handleReturnToWork(msg);
        return;
      }

      const seqId = activeSequenceIdRef.current + 1;
      activeSequenceIdRef.current = seqId;

      const routing = resolveExecutiveTargets(msg, selectedTarget, alreadySpokenRef.current);
      const isRoundTable = routing.targets.length >= 3;
      const category: 'normal' | 'meeting' =
        officeModeRef.current === 'meeting' || isRoundTable ? 'meeting' : 'normal';

      showBubbleAndLog('ceo', msg, category, 4800);

      if (routing.mode === 'round_table') {
        alreadySpokenRef.current = [];
      }

      // If CEO asks 3+ executives to report while in normal office mode, gather everyone at the conference table!
      if (isRoundTable && officeModeRef.current === 'normal') {
        handleCallMeeting(msg, true);
      }

      const querySingleExecutive = async (
        deptId: DepartmentKey,
        peerReports: Array<{ deptKey: string; name: string; summary: string }>
      ) => {
        const detailed = await invokeDumriAutonomousHQDetailed<{
          ok?: boolean;
          reply?: string;
          replyText?: string;
          spokenText?: string;
          resultSummary?: string;
          aiModel?: string;
          engineMode?: string;
          usesExternalLlm?: boolean;
          antigravityQueued?: boolean;
          antigravityQueueId?: string;
          quotaExhausted?: boolean;
          geminiErrorHint?: string | null;
          error?: string;
          autonomousActionsApplied?: string[];
          delegatedTo?: Array<{ deptKey: DepartmentKey; title: string; reason: string }>;
        }>(
          {
            action: 'executive_chat',
            deptKey: deptId,
            message: msg,
            history: chatHistoryRef.current.slice(-10),
            meetingContext:
              routing.targets.length > 1
                ? routing.mode
                : officeModeRef.current === 'meeting'
                ? 'meeting'
                : 'normal',
            peerReports,
          },
          34000
        );

        const res = detailed.data;
        const cloudText = (res?.replyText || res?.reply || '').trim();
        if (detailed.ok && res?.ok && cloudText) {
          authErrorNotifiedRef.current = false;
          const actions = Array.isArray(res.autonomousActionsApplied)
            ? res.autonomousActionsApplied.filter(Boolean)
            : [];
          const isNativeBrain =
            res.aiModel === 'supabase_native_brain_v1' ||
            res.engineMode === 'supabase_native_brain_v1' ||
            res.usesExternalLlm === false;
          const isQuotaOrFallback = Boolean(
            !isNativeBrain &&
              (res.quotaExhausted ||
                !res.aiModel ||
                res.aiModel === 'quota_exhausted' ||
                res.aiModel === 'cloud_rule_engine' ||
                res.aiModel.includes('fallback'))
          );
          const engineBadge = isNativeBrain
            ? '🧠 Supabase Native Brain (0฿ • ข้อมูลสด DB)'
            : isQuotaOrFallback
            ? '⚠️ โควตา AI เต็มชั่วคราว'
            : `🧠 คิดวิเคราะห์สด (${res.aiModel})`;
          const bridgeBadge = res.antigravityQueued
            ? `🤖 ส่งคิวเข้า Antigravity Bridge แล้ว${res.antigravityQueueId ? ` (#${res.antigravityQueueId})` : ''}`
            : '';
          const badges = [engineBadge, bridgeBadge, ...actions].filter(Boolean);

          return {
            ok: true,
            isAuthError: false,
            displayText: cloudText,
            spokenText: (res.spokenText || cloudText).trim(),
            summary: (res.resultSummary || cloudText).slice(0, 260),
            actionsApplied: badges,
            delegatedTo: Array.isArray(res.delegatedTo) ? res.delegatedTo : [],
          };
        }

        // Founder Rule #52: NEVER fake a canned local reply when Cloud fails! Report exact cause transparently.
        const polite = OFFICE_CHARACTER_MAP[deptId].isFemale ? 'ค่ะ' : 'ครับ';
        const errorText = detailed.isAuthError
          ? `🔒 ไม่สามารถเชื่อมต่อระบบ HQ บนคลาวด์ได้ (HTTP ${detailed.httpStatus}: ${detailed.error || 'Admin JWT ยังไม่ยืนยันตัวตน'}) — กรุณาออกจากระบบแล้วล็อกอินด้วยบัญชีแอดมินจริงของคุณใหม่เพื่อรับสิทธิ์ JWT จริง${polite}`
          : `⚠️ ไม่สามารถเชื่อมต่อ Supabase Native Brain ได้ชั่วคราว (${detailed.error || res?.error || 'เครือข่ายขัดข้อง'}) — กรุณาส่งคำสั่งใหม่อีกครั้ง${polite}`;

        return {
          ok: false,
          isAuthError: detailed.isAuthError,
          displayText: errorText,
          spokenText: errorText,
          summary: errorText.slice(0, 180),
          actionsApplied: [] as string[],
          delegatedTo: [] as Array<{ deptKey: DepartmentKey; title: string; reason: string }>,
        };
      };

      isReplyingRef.current = true;
      setIsReplying(true);

      // Single-executive direct command (walks into CEO glass room in normal mode, or answers at meeting table)
      if (routing.targets.length === 1) {
        const responderId = routing.targets[0];
        const responderProfile = OFFICE_CHARACTER_MAP[responderId];
        const replyPromise = querySingleExecutive(responderId, []);

        const deliverReply = async () => {
          const result = await replyPromise;
          if (activeSequenceIdRef.current !== seqId) return;
          isReplyingRef.current = false;
          setIsReplying(false);
          if (!alreadySpokenRef.current.includes(responderId)) {
            alreadySpokenRef.current = [...alreadySpokenRef.current, responderId];
          }
          showBubbleAndLog(responderId, result.displayText, category, 7200, result.actionsApplied);
          if (voiceOnRef.current) {
            speakThaiVoice(result.spokenText);
          }
          // If this AI executive autonomously delegated a task to another department, animate the handoff walk!
          if (result.delegatedTo.length > 0 && officeModeRef.current === 'normal') {
            const targetDept = result.delegatedTo[0].deptKey;
            if (targetDept && targetDept !== responderId) {
              setTimeout(() => {
                if (officeModeRef.current === 'normal' && !isCollabRunningRef.current) {
                  triggerEmote(responderId, '🤝', 1600);
                  walkCharacterTo(responderId, targetDept, OFFICE_ROOMS[targetDept].visit, 'talking', () => {
                    triggerEmote(targetDept, '!', 1400);
                    setTimeout(() => {
                      if (officeModeRef.current === 'normal') sendBackToOwnDesk(responderId);
                    }, 3200);
                  });
                }
              }, 2200);
            }
          }
        };

        if (officeModeRef.current === 'normal') {
          appendLog(
            'sys',
            `${formatCharacterDisplayName(responderProfile)} กำลังเดินเข้ามานั่งวิเคราะห์งานในห้องกระจก CEO...`,
            'normal'
          );
          summonExecutiveToCeoRoom(responderId, () => {
            deliverReply();
          });
        } else {
          triggerEmote(responderId, '💭', 2400);
          setTimeout(() => {
            deliverReply();
          }, 400);
        }
        return;
      }

      // Multi-executive sequential Round-Table / Remaining / 2-Exec briefing!
      const targetLabels = routing.targets.map((d) => OFFICE_CHARACTER_MAP[d].short).join(' → ');
      appendLog(
        'sys',
        `เปิดรอบรายงานอิสระทีละฝ่าย (${routing.targets.length} ฝ่าย: ${targetLabels}) โดยแต่ละคนคิดจากข้อมูลสดของสายงานตัวเอง...`,
        category
      );

      // If 2 executives summoned in normal mode, invite BOTH into the 2 guest chairs inside CEO's glass office!
      if (routing.targets.length === 2 && officeModeRef.current === 'normal') {
        routing.targets.forEach((d) => summonExecutiveToCeoRoom(d));
      }

      const peerReports: Array<{ deptKey: string; name: string; summary: string }> = [];
      let abortedOnAuth = false;
      for (let i = 0; i < routing.targets.length; i += 1) {
        if (activeSequenceIdRef.current !== seqId) break;
        const deptId = routing.targets[i];
        const prof = OFFICE_CHARACTER_MAP[deptId];
        triggerEmote(deptId, '💭', 3000);
        bubblesRef.current[deptId] = {
          text: `กำลังวิเคราะห์ข้อมูลสดฝ่าย ${prof.short}…`,
          until: Date.now() + 12000,
        };

        const result = await querySingleExecutive(deptId, peerReports);
        if (activeSequenceIdRef.current !== seqId) break;

        if (result.isAuthError) {
          abortedOnAuth = true;
          triggerEmote(deptId, '!', 2000);
          showBubbleAndLog(deptId, result.displayText, category, 8000);
          break;
        }

        if (!alreadySpokenRef.current.includes(deptId)) {
          alreadySpokenRef.current = [...alreadySpokenRef.current, deptId];
        }
        peerReports.push({ deptKey: deptId, name: prof.name, summary: result.summary });

        triggerEmote(deptId, '💬', 1600);
        showBubbleAndLog(deptId, result.displayText, category, 7000, result.actionsApplied);

        if (i < routing.targets.length - 1) {
          await new Promise((r) => setTimeout(r, 650));
        }
      }

      if (activeSequenceIdRef.current === seqId) {
        isReplyingRef.current = false;
        setIsReplying(false);
        if (!abortedOnAuth) {
          appendLog(
            'sys',
            `รายงานครบทั้ง ${routing.targets.length} ฝ่ายเรียบร้อย ท่าน CEO สามารถสั่งงานเจาะจงรายฝ่ายหรืออนุมัติแผนต่อได้เลยครับ`,
            category
          );
        }
      }
    },
    [
      appendLog,
      handleCallMeeting,
      handleReturnToWork,
      selectedTarget,
      sendBackToOwnDesk,
      showBubbleAndLog,
      summonExecutiveToCeoRoom,
      triggerEmote,
      walkCharacterTo,
    ]
  );

  // Click any executive sprite on the 2.5D map -> select & invite them into CEO's glass room!
  const handleCharacterPress = useCallback(
    (charId: OfficeCharacterId) => {
      if (charId === 'ceo') {
        setSelectedTarget('auto');
        return;
      }
      setSelectedTarget(charId);
      const profile = OFFICE_CHARACTER_MAP[charId];
      const polite = profile.isFemale ? 'ค่ะ' : 'ครับ';

      if (officeModeRef.current === 'normal') {
        appendLog('sys', `ท่าน CEO เรียก ${formatCharacterDisplayName(profile)} เข้ามานั่งคุยในห้องกระจก CEO`, 'normal');
        summonExecutiveToCeoRoom(charId, () => {
          triggerEmote(charId, '💬', 1500);
          showBubbleAndLog(
            charId,
            `สวัสดี${polite}ท่าน CEO ${profile.name} เข้ามานั่งพร้อมรับคำสั่งแล้ว${polite}!`,
            'normal',
            4500
          );
        });
      } else {
        triggerEmote(charId, '💬', 1400);
        showBubbleAndLog(
          charId,
          `พร้อมรายงานในที่ประชุม${polite}ท่าน CEO!`,
          'meeting',
          3600
        );
      }
    },
    [appendLog, showBubbleAndLog, summonExecutiveToCeoRoom, triggerEmote]
  );

  // Battery-friendly 30fps movement loop + REAL Supabase Realtime work triggers + idle online benchmark study (Rule #52)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      isAppActiveRef.current = nextState === 'active';
    });

    let lastMs = Date.now();
    const frameTimer = setInterval(() => {
      if (!isAppActiveRef.current) {
        lastMs = Date.now();
        return;
      }
      const now = Date.now();
      const dtSec = Math.min(0.08, Math.max(0.016, (now - lastMs) / 1000));
      lastMs = now;

      let needsVisualTick = false;
      for (const ch of Object.values(charsRef.current)) {
        if (ch.path.length > 0) {
          needsVisualTick = true;
          const arrived = advanceCharacterStep(ch, dtSec, 22);
          if (arrived) {
            const cb = arrivalCbRef.current[ch.id];
            delete arrivalCbRef.current[ch.id];
            cb?.();
          }
        }
      }

      if (needsVisualTick || now % 120 < 40) {
        setRenderTick((t) => (t + 1) % 100000);
      }
    }, 34);

    // 1) Initial truthful sync from Supabase (zero fabricated work!)
    syncRealSystemState(false);

    // 2) Subscribe to REAL operational events on Supabase Realtime so characters react ONLY to real system work!
    const realtimeChannel = supabase
      .channel('dumri-hq-real-work-events')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders' }, (payload: any) => {
        const ordNo = payload?.new?.order_no || payload?.new?.id || '';
        triggerEmote('coo', '!', 2500);
        showBubbleAndLog('coo', `⚡ มีออเดอร์จริงใหม่เข้าสู่ระบบ #${ordNo} กำลังตรวจสอบการจับคู่ไรเดอร์ครับ!`, 'collab', 6200);
        syncRealSystemState(false);
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'complaints' }, (payload: any) => {
        const subj = payload?.new?.subject || 'เรื่องร้องเรียนใหม่';
        triggerEmote('cx', '!', 2500);
        showBubbleAndLog('cx', `⚡ มีเรื่องร้องเรียนจริงใหม่เข้าระบบ: "${subj}" กำลังเข้าตรวจสอบทันทีค่ะ!`, 'collab', 6200);
        syncRealSystemState(false);
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'withdrawal_requests' }, (payload: any) => {
        const amt = payload?.new?.amount ? ` ฿${payload.new.amount}` : '';
        triggerEmote('cfo', '!', 2500);
        showBubbleAndLog('cfo', `⚡ มีคำขอถอนเงินจริงเข้ามาใหม่${amt} กำลังตรวจสอบรอบโอน T+1 ค่ะ!`, 'collab', 6200);
        syncRealSystemState(false);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'hq_tasks' }, () => {
        syncRealSystemState(false);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'hq_antigravity_queue' }, (payload: any) => {
        const row = payload?.new;
        if (row?.status === 'completed' && row?.antigravity_reply) {
          const targetDept: DepartmentKey = (ALL_EXECUTIVE_ORDER.includes(row.dept_key) ? row.dept_key : 'cto') as DepartmentKey;
          const actionsTaken = Array.isArray(row.actions_taken) ? row.actions_taken.map(String) : [];
          triggerEmote(targetDept, '💡', 3200);
          showBubbleAndLog(
            targetDept,
            `🤖 [Antigravity Bridge ตอบกลับ #${row.id}]: ${String(row.antigravity_reply)}`,
            'normal',
            9000,
            ['🤖 Antigravity Command Bridge ดำเนินการเสร็จแล้ว', ...actionsTaken]
          );
          if (voiceOnRef.current) {
            speakThaiVoice(String(row.antigravity_reply).slice(0, 260));
          }
          syncRealSystemState(false);
        }
      })
      .subscribe();

    // 3) Periodic live workload re-sync every 60s (truth check only — zero Gemini cost!)
    const workloadSyncTimer = setInterval(() => {
      if (isAppActiveRef.current) {
        syncRealSystemState(false);
      }
    }, 60000);

    // 4) Rule #52 Idle Online Self-Study (Quota-Safe): run at most every 30 minutes (server also enforces 1/dept/day cap)
    const idleStudyInterval = setInterval(() => {
      if (
        isAppActiveRef.current &&
        officeModeRef.current === 'normal' &&
        !isStudyingRef.current &&
        !isReplyingRef.current &&
        !isCollabRunningRef.current
      ) {
        triggerRealOnlineStudy(undefined, false);
      }
    }, 1800000);

    return () => {
      sub.remove();
      clearInterval(frameTimer);
      clearInterval(workloadSyncTimer);
      clearInterval(idleStudyInterval);
      try {
        supabase.removeChannel(realtimeChannel);
      } catch {}
      Object.values(guestReturnTimersRef.current).forEach((t) => t && clearTimeout(t));
      stopThaiVoice();
    };
  }, [showBubbleAndLog, syncRealSystemState, triggerEmote, triggerRealOnlineStudy]);

  const busyDeptCount = ALL_EXECUTIVE_ORDER.filter((dk) => realityMap[dk].mode === 'real_work').length;
  const idleStudyDeptCount = ALL_EXECUTIVE_ORDER.length - busyDeptCount;

  const nowMs = Date.now();
  const sortedChars = [...OFFICE_CHARACTERS].sort(
    (a, b) => charsRef.current[a.id].y - charsRef.current[b.id].y
  );
  const filteredChat = chatLog.filter((m) => activeChatTab === 'all' || m.category === activeChatTab);

  // Subtle ambient LED blink state
  const ledPulse = Math.floor(nowMs / 380) % 2 === 0;

  return (
    <View style={styles.wrapper}>
      {/* TOP RPG COMMAND TOOLBAR */}
      <View style={styles.toolbar}>
        <View style={styles.toolbarBtns}>
          <TouchableOpacity
            style={[styles.rpgBtn, styles.rpgBtnGold]}
            onPress={() => handleCallMeeting()}
            activeOpacity={0.85}
          >
            <Text style={styles.rpgBtnGoldText}>🔔 เรียกประชุมทีม</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.rpgBtn, styles.rpgBtnDark]}
            onPress={() => handleReturnToWork()}
            activeOpacity={0.85}
          >
            <Text style={styles.rpgBtnDarkText}>🏢 กลับห้องทำงาน</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.rpgBtn, styles.rpgBtnTeal, isStudyingOnline && { opacity: 0.7 }]}
            disabled={isStudyingOnline}
            onPress={() => {
              const chosenDept = selectedTarget !== 'auto' ? selectedTarget : undefined;
              triggerRealOnlineStudy(chosenDept, true);
            }}
            activeOpacity={0.85}
          >
            <Text style={styles.rpgBtnDarkText}>
              {isStudyingOnline ? '⏳ กำลังค้นข้อมูลออนไลน์...' : '📚 ศึกษาเจ้าใหญ่ออนไลน์'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.rpgBtn, styles.rpgBtnDark]}
            onPress={() => syncRealSystemState(true)}
            activeOpacity={0.85}
          >
            <Text style={styles.rpgBtnDarkText}>🔄 เช็กงานจริง</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.rpgBtn,
              voiceOn ? styles.rpgBtnVoiceOn : styles.rpgBtnDark,
            ]}
            onPress={() => {
              const next = !voiceOn;
              setVoiceOn(next);
              if (!next) stopThaiVoice();
            }}
            activeOpacity={0.85}
          >
            <Text style={voiceOn ? styles.rpgBtnGoldText : styles.rpgBtnDarkText}>
              {voiceOn ? '🔊 เสียง: เปิด' : '🔇 เสียง: ปิด'}
            </Text>
          </TouchableOpacity>
        </View>

        <View
          style={[
            styles.modeBadge,
            officeMode === 'meeting' && styles.modeBadgeMeeting,
          ]}
        >
          <Text style={styles.modeBadgeText}>
            {officeMode === 'meeting'
              ? '🏛️ กำลังประชุมโต๊ะกลาง (7/7)'
              : busyDeptCount > 0
              ? `⚡ งานจริง ${busyDeptCount} ฝ่าย • 📚 ศึกษาออนไลน์ ${idleStudyDeptCount} ฝ่าย`
              : `📚 ว่างงานหน้างาน 6/6 • โหมดศึกษาเจ้าใหญ่ออนไลน์`}
          </Text>
        </View>
      </View>

      {/* RESPONSIVE 2-COLUMN (DESKTOP/TABLET) OR STACKED (MOBILE) LAYOUT */}
      <View style={[styles.mainGrid, isWide ? styles.mainGridRow : styles.mainGridCol]}>
        {/* LEFT / TOP: 2.5D HD PIXEL-ART OFFICE STAGE */}
        <View
          style={[
            styles.stageOuter,
            isWide ? { flex: 1.65 } : { width: '100%' },
          ]}
          onLayout={(e) => {
            const w = Math.floor(e.nativeEvent.layout.width);
            if (w > 120 && Math.abs(w - stageWidth) > 4) {
              setStageWidth(w);
            }
          }}
        >
          <View style={[styles.stageCanvas, { width: '100%', height: stageHeight }]}>
            <Image
              source={OFFICE_25D_STAGE}
              style={styles.stageImage}
              resizeMode="cover"
            />

            {/* Subtle Ambient Animated LEDs & Coin Glints */}
            <View
              pointerEvents="none"
              style={[
                styles.ambientLed,
                {
                  left: '23.4%',
                  top: '22.0%',
                  backgroundColor: ledPulse ? '#38BDF8' : '#22C55E',
                },
              ]}
            />
            <View
              pointerEvents="none"
              style={[
                styles.ambientLed,
                {
                  left: '28.1%',
                  top: '24.4%',
                  backgroundColor: ledPulse ? '#22C55E' : '#FACC15',
                },
              ]}
            />
            <View
              pointerEvents="none"
              style={[
                styles.ambientGoldSparkle,
                {
                  left: '80.6%',
                  top: '24.2%',
                  opacity: ledPulse ? 0.95 : 0.25,
                },
              ]}
            />
            <View
              pointerEvents="none"
              style={[
                styles.ambientGoldSparkle,
                {
                  left: '78.8%',
                  top: '51.5%',
                  opacity: ledPulse ? 0.25 : 0.95,
                },
              ]}
            />

            {/* Depth-Sorted 2.5D Animated Characters + Ragnarok Overhead Bubbles */}
            {sortedChars.map((profile) => {
              const rt = charsRef.current[profile.id];
              const pend =
                profile.id !== 'ceo' ? pendingEscalations?.[profile.id] || 0 : 0;
              const reality =
                profile.id !== 'ceo' ? realityMap[profile.id] : undefined;
              return (
                <PixelExecutiveSprite
                  key={`${profile.id}-${renderTick >= 0 ? 'live' : ''}`}
                  profile={profile}
                  runtime={rt}
                  stageWidth={stageWidth}
                  nowMs={nowMs}
                  selected={selectedTarget === profile.id}
                  pendingCount={pend}
                  reality={reality}
                  bubble={bubblesRef.current[profile.id]}
                  emote={emotesRef.current[profile.id]}
                  onPress={() => handleCharacterPress(profile.id)}
                />
              );
            })}

            {/* Bottom Target Hint Overlay */}
            <View pointerEvents="none" style={styles.stageHintPill}>
              <Text style={styles.stageHintText} numberOfLines={1}>
                {selectedTarget === 'auto'
                  ? '🎯 แตะตัวละครเพื่อเรียกเข้ามานั่งคุยในห้องกระจก CEO • หรือพิมพ์สั่งงานได้เลย'
                  : `🎯 กำลังคุยในห้องกระจก CEO กับ: ${formatCharacterDisplayName(OFFICE_CHARACTER_MAP[selectedTarget])}`}
              </Text>
            </View>
          </View>
        </View>

        {/* RIGHT / BOTTOM: RAGNAROK ONLINE CHAT & COMMAND WINDOW */}
        <View
          style={[
            styles.roPanel,
            isWide
              ? { flex: 1, height: Math.max(360, stageHeight) }
              : { width: '100%', height: 370 },
          ]}
        >
          {/* RO Window Title Bar + Filter Tabs */}
          <View style={styles.roTitleBar}>
            <View style={styles.roTitleLeft}>
              <View style={styles.onlineDot} />
              <Text style={styles.roTitleText}>DUMRI HQ CHAT</Text>
              {isReplying && <ActivityIndicator size="small" color="#FACC15" style={{ marginLeft: 4 }} />}
            </View>
            <View style={styles.roTabs}>
              {(
                [
                  { id: 'all', label: 'ทั้งหมด' },
                  { id: 'meeting', label: 'ประชุม' },
                  { id: 'collab', label: 'งานจริง/ศึกษา' },
                ] as const
              ).map((tab) => {
                const active = activeChatTab === tab.id;
                return (
                  <TouchableOpacity
                    key={tab.id}
                    style={[styles.roTabBtn, active && styles.roTabBtnActive]}
                    onPress={() => setActiveChatTab(tab.id)}
                  >
                    <Text style={[styles.roTabText, active && styles.roTabTextActive]}>
                      {tab.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* Character Target Dropdown (Rule #53: >= 5 options MUST use CompactSelectDropdown) */}
          <View style={styles.chipsRow}>
            <View style={{ flex: 1 }}>
              <CompactSelectDropdown
                title="เลือกผู้บริหารที่จะสนทนา / สั่งงาน"
                prefixIcon="🎯"
                value={selectedTarget}
                options={[
                  { value: 'auto', label: 'อัตโนมัติ (ระบบเลือกฝ่ายที่เกี่ยวข้อง)' },
                  ...(['cto', 'cfo', 'coo', 'cmo', 'cx', 'legal'] as DepartmentKey[]).map(
                    (dept) => {
                      const p = OFFICE_CHARACTER_MAP[dept];
                      return {
                        value: dept,
                        label: `${p.short} — ${formatCharacterDisplayName(p)}`,
                      };
                    }
                  ),
                ]}
                onSelect={(val) => {
                  if (val === 'auto') {
                    setSelectedTarget('auto');
                  } else {
                    handleCharacterPress(val as DepartmentKey);
                  }
                }}
              />
            </View>
            {selectedTarget !== 'auto' && onOpenDepartmentDetail && (
              <TouchableOpacity
                style={styles.detailLinkBtn}
                onPress={() => onOpenDepartmentDetail(selectedTarget)}
              >
                <Text style={styles.detailLinkText}>📞 สายด่วน</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Scrolling Ragnarok Chat Feed */}
          <ScrollView
            ref={chatScrollRef}
            style={styles.chatScroll}
            contentContainerStyle={styles.chatScrollContent}
            nestedScrollEnabled
          >
            {filteredChat.map((entry) => (
              <View key={entry.id} style={styles.chatRow}>
                <Text style={styles.chatLine}>
                  <Text style={styles.chatTime}>[{entry.time}] </Text>
                  <Text style={[styles.chatSender, { color: entry.color }]}>
                    [{entry.name}]
                  </Text>
                  <Text style={styles.chatBody}>: {entry.text}</Text>
                </Text>
                {entry.actionsBadge && entry.actionsBadge.length > 0 && (() => {
                  const isWarnBadge = entry.actionsBadge.some(
                    (act) => act.includes('⚠️') || act.includes('โควตา AI เต็ม')
                  );
                  const isBridgeBadge = !isWarnBadge && entry.actionsBadge.some((act) => act.includes('🤖'));
                  return (
                    <View
                      style={[
                        styles.actionBadgeWrap,
                        isWarnBadge && styles.actionBadgeWrapWarn,
                        isBridgeBadge && styles.actionBadgeWrapBridge,
                      ]}
                    >
                      {entry.actionsBadge.map((act, idx) => (
                        <Text
                          key={idx}
                          style={[
                            styles.actionBadgeText,
                            isWarnBadge && styles.actionBadgeTextWarn,
                            isBridgeBadge && styles.actionBadgeTextBridge,
                          ]}
                        >
                          {isWarnBadge || act.includes('🤖') ? act : `⚡ ${act}`}
                        </Text>
                      ))}
                    </View>
                  );
                })()}
              </View>
            ))}
          </ScrollView>

          {/* Quick Executive Prompts Dropdown (Rule #53: >= 5 options MUST use CompactSelectDropdown) */}
          <View style={styles.quickPromptsBar}>
            <CompactSelectDropdown
              title="เลือกคำสั่งด่วนถึงทีมผู้บริหาร"
              placeholder="⚡ เลือกคำสั่งด่วนถึงทีมบริหาร (7 หัวข้อ)..."
              prefixIcon="⚡"
              value=""
              options={[
                { label: '📋 มีอะไรต้องอนุมัติบ้าง', value: 'มีอะไรที่ผมต้องอนุมัติบ้าง' },
                {
                  label: '🚨 ตรวจปัญหาทั้งหมด',
                  value: 'ตรวจสอบปัญหาและความเสี่ยงทั้งหมดในระบบตอนนี้',
                },
                {
                  label: '💻 CTO รายงาน Play Store',
                  value: 'CTO รายงานความพร้อมระบบและบล็อกเกอร์ Play Store หน่อยครับ',
                },
                { label: '📊 รายงานครบ 6 ฝ่าย', value: 'รายงานผลการทำงานของแต่ละคนเริ่ม' },
                {
                  label: '💰 สรุปยอดวันนี้',
                  value: 'CFO สรุปยอดผู้ใช้งาน ยอดออเดอร์ และตัวเลขเงินวันนี้',
                },
                {
                  label: '🛵 สถานะไรเดอร์',
                  value: 'COO รายงานสถานะไรเดอร์และร้านค้าใน อ.ศรีธาตุ-อ.ท่าคันโท',
                },
                {
                  label: '⚖️ ตรวจ PDPA',
                  value: 'ทนายกฤษดา ตรวจรายการกฎหมาย PDPA และ Play Store ที่ต้องปิดด่วน',
                },
              ]}
              onSelect={(msg) => {
                if (msg) handleCeoSend(String(msg));
              }}
            />
          </View>

          {/* CEO Chat Input Box */}
          <View style={styles.inputRow}>
            <TextInput
              value={chatInput}
              onChangeText={setChatInput}
              placeholder="พิมพ์สั่งทีม หรือพิมพ์ 'ประชุม'..."
              placeholderTextColor="#94A3B8"
              style={styles.chatInput}
              returnKeyType="send"
              onSubmitEditing={() => handleCeoSend(chatInput)}
            />
            <TouchableOpacity
              style={[styles.sendBtn, !chatInput.trim() && { opacity: 0.6 }]}
              onPress={() => handleCeoSend(chatInput)}
              disabled={!chatInput.trim()}
              activeOpacity={0.85}
            >
              <Text style={styles.sendBtnText}>ส่ง</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </View>
  );
}

const spriteStyles = StyleSheet.create({
  anchor: {
    position: 'absolute',
    width: 0,
    height: 0,
    alignItems: 'center',
    justifyContent: 'flex-end',
    overflow: 'visible',
  },
  namePill: {
    backgroundColor: 'rgba(11, 25, 44, 0.88)',
    borderWidth: 1,
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
  },
  namePillText: {
    ...makeFontStyle('800'),
  },
  realityStatusPill: {
    marginTop: 1.5,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderWidth: 1,
  },
  realityStatusWork: {
    backgroundColor: 'rgba(6, 78, 59, 0.92)',
    borderColor: '#34D399',
  },
  realityStatusStudy: {
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    borderColor: 'rgba(56, 189, 248, 0.55)',
  },
  realityStatusText: {
    color: '#E2E8F0',
    ...makeFontStyle('700'),
  },
  roBubble: {
    position: 'absolute',
    backgroundColor: 'rgba(9, 15, 29, 0.93)',
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 5,
    minWidth: 96,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.45,
    shadowRadius: 4,
    elevation: 6,
  },
  roBubbleText: {
    fontSize: 10.5,
    lineHeight: 14.5,
    ...makeFontStyle('600'),
  },
  roBubbleTail: {
    position: 'absolute',
    bottom: -6,
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderTopWidth: 6,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  emoteBox: {
    position: 'absolute',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.8,
    borderColor: '#0F172A',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 3,
    elevation: 5,
  },
  emoteText: {
    fontSize: 12,
    ...makeFontStyle('900'),
  },
  pendingBadge: {
    position: 'absolute',
    backgroundColor: '#EF4444',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    borderRadius: 99,
    minWidth: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  pendingBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    ...makeFontStyle('900'),
  },
});

const styles = StyleSheet.create({
  wrapper: {
    gap: 10,
  },
  toolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  toolbarBtns: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  rpgBtn: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: 'rgba(250, 204, 21, 0.55)',
  },
  rpgBtnGold: {
    backgroundColor: '#FACC15',
  },
  rpgBtnDark: {
    backgroundColor: '#1E293B',
  },
  rpgBtnTeal: {
    backgroundColor: '#0F766E',
  },
  rpgBtnVoiceOn: {
    backgroundColor: '#FDE047',
  },
  rpgBtnGoldText: {
    color: '#0B192C',
    fontSize: 12,
    ...makeFontStyle('800'),
  },
  rpgBtnDarkText: {
    color: '#F8FAFC',
    fontSize: 12,
    ...makeFontStyle('700'),
  },
  modeBadge: {
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: 'rgba(250, 204, 21, 0.45)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
  },
  modeBadgeMeeting: {
    backgroundColor: '#78350F',
    borderColor: '#FACC15',
  },
  modeBadgeText: {
    color: '#FEF08A',
    fontSize: 11,
    ...makeFontStyle('700'),
  },
  mainGrid: {
    gap: 10,
  },
  mainGridRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  mainGridCol: {
    flexDirection: 'column',
  },
  stageOuter: {
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: '#334155',
    backgroundColor: '#0F172A',
  },
  stageCanvas: {
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: '#0F172A',
  },
  stageImage: {
    width: '100%',
    height: '100%',
  },
  ambientLed: {
    position: 'absolute',
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  ambientGoldSparkle: {
    position: 'absolute',
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#FEF9C3',
  },
  stageHintPill: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 6,
    backgroundColor: 'rgba(11, 25, 44, 0.86)',
    borderWidth: 1,
    borderColor: 'rgba(250, 204, 21, 0.45)',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    alignSelf: 'flex-start',
  },
  stageHintText: {
    color: '#FEF08A',
    fontSize: 10.5,
    ...makeFontStyle('600'),
  },
  roPanel: {
    backgroundColor: '#0B1221',
    borderRadius: 14,
    borderWidth: 2,
    borderColor: '#475569',
    overflow: 'hidden',
    flexDirection: 'column',
  },
  roTitleBar: {
    backgroundColor: '#1E293B',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(250, 204, 21, 0.45)',
    paddingHorizontal: 10,
    paddingVertical: 7,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  roTitleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  onlineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#22C55E',
  },
  roTitleText: {
    color: '#FDE047',
    fontSize: 12,
    letterSpacing: 0.5,
    ...makeFontStyle('900'),
  },
  roTabs: {
    flexDirection: 'row',
    gap: 4,
  },
  roTabBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 5,
    backgroundColor: '#0F172A',
  },
  roTabBtnActive: {
    backgroundColor: '#FACC15',
  },
  roTabText: {
    color: '#CBD5E1',
    fontSize: 10,
    ...makeFontStyle('700'),
  },
  roTabTextActive: {
    color: '#0B192C',
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
    backgroundColor: '#0A101E',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(51, 65, 85, 0.8)',
  },
  chipBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 5,
    backgroundColor: '#1E293B',
  },
  chipBtnActive: {
    backgroundColor: '#FACC15',
  },
  chipText: {
    color: '#E2E8F0',
    fontSize: 10.5,
    ...makeFontStyle('700'),
  },
  chipTextActive: {
    color: '#0B192C',
  },
  detailLinkBtn: {
    marginLeft: 'auto',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 5,
    backgroundColor: '#14532D',
    borderWidth: 1,
    borderColor: '#22C55E',
  },
  detailLinkText: {
    color: '#DCFCE7',
    fontSize: 10,
    ...makeFontStyle('700'),
  },
  chatScroll: {
    flex: 1,
  },
  chatScrollContent: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  chatRow: {
    flexDirection: 'row',
  },
  chatLine: {
    fontSize: 11.5,
    lineHeight: 16.5,
  },
  chatTime: {
    color: '#64748B',
    fontSize: 10,
  },
  chatSender: {
    ...makeFontStyle('800'),
  },
  chatBody: {
    color: '#F1F5F9',
    ...makeFontStyle('500'),
  },
  quickPromptsBar: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(51, 65, 85, 0.7)',
    backgroundColor: '#0A101E',
  },
  quickPromptsContent: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    gap: 6,
    alignItems: 'center',
  },
  quickChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
  },
  quickChipText: {
    color: '#E2E8F0',
    fontSize: 10.5,
    ...makeFontStyle('600'),
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 7,
    backgroundColor: '#090F1D',
    borderTopWidth: 1,
    borderTopColor: 'rgba(250, 204, 21, 0.45)',
  },
  chatInput: {
    flex: 1,
    backgroundColor: '#111B30',
    borderWidth: 1,
    borderColor: '#475569',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: Platform.OS === 'web' ? 7 : 6,
    color: '#FFFFFF',
    fontSize: 12.5,
  },
  sendBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  sendBtnText: {
    color: '#0B192C',
    fontSize: 12.5,
    ...makeFontStyle('900'),
  },
  actionBadgeWrap: {
    marginTop: 3,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: 'rgba(16, 185, 129, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(52, 211, 153, 0.35)',
    gap: 2,
  },
  actionBadgeText: {
    color: '#6EE7B7',
    fontSize: 10.5,
    lineHeight: 14,
    ...makeFontStyle('700'),
  },
  actionBadgeWrapWarn: {
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderColor: 'rgba(251, 191, 36, 0.55)',
  },
  actionBadgeTextWarn: {
    color: '#FCD34D',
  },
  actionBadgeWrapBridge: {
    backgroundColor: 'rgba(99, 102, 241, 0.18)',
    borderColor: 'rgba(129, 140, 248, 0.55)',
  },
  actionBadgeTextBridge: {
    color: '#C7D2FE',
  },
});
