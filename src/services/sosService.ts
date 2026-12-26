import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import { StorageUploadService } from './storageUploadService';
import { SosAlertSoundService } from './sosAlertSoundService';
import { parseValidCoord } from '../utils/navigationHelper';
import { SOS_GPS_INTERVAL_MS } from '../utils/sosIncidentRules';

const STORAGE_KEY_DEVICE_ID = 'dumri_install_device_id_v1';

export interface SosIncidentRecord {
  id: number;
  incident_code: string;
  reporter_user_id: number;
  reporter_phone: string | null;
  reporter_device_id: string | null;
  incident_kind: 'accident' | 'crime_police';
  is_bystander: boolean;
  is_silent_mode: boolean;
  description: string;
  photo_path: string | null;
  vehicle_count_estimate: number | null;
  injured_count_estimate: number | null;
  province_code: string;
  district_code: string;
  address_text: string;
  lat: number;
  lng: number;
  search_radius_meters: number;
  expanded_at: string | null;
  admin_alerted_timeout_at: string | null;
  ai_triage_status: 'pending' | 'gemini_ok' | 'fallback_direct';
  ai_severity: 'critical' | 'high' | 'medium' | 'low';
  ai_summary_th: string | null;
  voice_brief_th: string | null;
  status: 'open' | 'accepted' | 'arrived' | 'resolved' | 'false_alarm' | 'cancelled';
  responder_user_id: number | null;
  accepted_at: string | null;
  arrived_at: string | null;
  resolved_at: string | null;
  response_seconds: number | null;
  cancelled_via_direct_call: boolean;
  cancel_reason: string | null;
  legal_hold: boolean;
  pdpa_expires_at: string;
  created_at: string;
}

export interface SosTrackPoint {
  id?: number;
  user_id?: number;
  lat: number;
  lng: number;
  accuracy_meters?: number | null;
  recorded_at: string;
}

let activeGpsTimer: ReturnType<typeof setInterval> | null = null;
let activeTrackingIncidentId: number | null = null;

export const SosService = {
  async getStableDeviceId(): Promise<string> {
    try {
      const existing = await AsyncStorage.getItem(STORAGE_KEY_DEVICE_ID);
      if (existing) return existing;
      const generated = `dumri-${Platform.OS}-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 8)}`;
      await AsyncStorage.setItem(STORAGE_KEY_DEVICE_ID, generated);
      return generated;
    } catch {
      return `dumri-${Platform.OS}-ephemeral`;
    }
  },

  async uploadSosEvidencePhoto(
    userId: number,
    uri: string,
    base64?: string | null
  ): Promise<string> {
    const path = `${userId}/sos_${Date.now()}.jpg`;
    const res = await StorageUploadService.uploadImageToBucket({
      bucket: 'community-sos-media',
      path,
      uri,
      base64,
    });
    return res.path;
  },

  async createSosIncident(params: {
    isBystander: boolean;
    description: string;
    photoPath?: string | null;
    vehicleCountEstimate?: number | null;
    injuredCountEstimate?: number | null;
    provinceCode: string;
    districtCode: string;
    addressText: string;
    lat: number;
    lng: number;
  }): Promise<{
    id: number;
    incident_code: string;
    nearby_online_volunteers: number;
  }> {
    const deviceId = await this.getStableDeviceId();
    const { data, error } = await supabase.rpc('fn_sos_create_incident', {
      p_incident_kind: 'accident',
      p_is_bystander: params.isBystander,
      p_is_silent_mode: false,
      p_description: params.description || '',
      p_photo_path: params.photoPath || null,
      p_vehicle_count_estimate:
        params.vehicleCountEstimate && params.vehicleCountEstimate > 0
          ? params.vehicleCountEstimate
          : null,
      p_injured_count_estimate:
        params.injuredCountEstimate && params.injuredCountEstimate > 0
          ? params.injuredCountEstimate
          : null,
      p_province_code: params.provinceCode || '',
      p_district_code: params.districtCode || '',
      p_address_text: params.addressText || '',
      p_lat: params.lat,
      p_lng: params.lng,
      p_device_id: deviceId,
    });
    if (error) throw new Error(error.message);

    const created = data as {
      id: number;
      incident_code: string;
      nearby_online_volunteers: number;
    };

    // Invoke Gemini Paid Triage asynchronously (falls back gracefully if offline/timeout)
    supabase.functions
      .invoke('sos-ai-triage', { body: { incident_id: created.id } })
      .catch(() => {});

    return created;
  },

  async getIncidentDetail(incidentId: number): Promise<{
    incident: SosIncidentRecord;
    responder_name: string | null;
    responder_phone: string | null;
    tracks: SosTrackPoint[];
  }> {
    const { data, error } = await supabase.rpc('fn_sos_get_incident_detail', {
      p_incident_id: incidentId,
    });
    if (error) throw new Error(error.message);
    return data as any;
  },

  async listMyRecentIncidents(userId: number): Promise<SosIncidentRecord[]> {
    if (!userId) return [];
    const { data, error } = await supabase
      .from('sos_incidents')
      .select('*')
      .eq('reporter_user_id', userId)
      .order('created_at', { ascending: false })
      .limit(10);
    if (error) throw new Error(error.message);
    return Array.isArray(data) ? (data as SosIncidentRecord[]) : [];
  },

  async listActiveQueueForVolunteer(): Promise<SosIncidentRecord[]> {
    const { data, error } = await supabase
      .from('sos_incidents')
      .select('*')
      .eq('incident_kind', 'accident')
      .in('status', ['open', 'accepted', 'arrived'])
      .order('created_at', { ascending: false })
      .limit(25);
    if (error) throw new Error(error.message);
    return Array.isArray(data) ? (data as SosIncidentRecord[]) : [];
  },

  async expandRadiusIfDue(incidentId: number): Promise<{
    expanded: boolean;
    search_radius_meters: number;
    nearby_online_volunteers: number;
  }> {
    const { data, error } = await supabase.rpc('fn_sos_expand_radius_if_due', {
      p_incident_id: incidentId,
    });
    if (error) throw new Error(error.message);
    return data as any;
  },

  async responderAction(
    incidentId: number,
    action: 'accept' | 'arrive' | 'resolve' | 'false_alarm'
  ) {
    const { data, error } = await supabase.rpc('fn_sos_responder_action', {
      p_incident_id: incidentId,
      p_action: action,
    });
    if (error) throw new Error(error.message);
    return data;
  },

  async cancelAfterDirectCall(
    incidentId: number,
    calledResponderDirectly: boolean,
    reason = ''
  ) {
    const { data, error } = await supabase.rpc('fn_sos_cancel_after_call', {
      p_incident_id: incidentId,
      p_called_responder_directly: calledResponderDirectly,
      p_reason: reason,
    });
    if (error) throw new Error(error.message);
    return data;
  },

  async pushLocationPing(
    incidentId: number,
    lat: number,
    lng: number,
    accuracyMeters?: number | null
  ): Promise<{ stopped: boolean }> {
    const { data, error } = await supabase.rpc('fn_sos_push_location_track', {
      p_incident_id: incidentId,
      p_lat: lat,
      p_lng: lng,
      p_accuracy_meters: accuracyMeters ?? null,
    });
    if (error) throw new Error(error.message);
    return (data as { stopped: boolean }) || { stopped: false };
  },

  /**
   * Fetches the freshest reporter GPS coordinate (5-second heartbeat) right before launching
   * Google Maps navigation, timing out gracefully in 2.5s so responders are never blocked.
   */
  async resolveLatestIncidentNavPoint(
    fallbackIncident: SosIncidentRecord
  ): Promise<{ lat: number; lng: number; addressText: string }> {
    const fallbackLat = parseValidCoord(fallbackIncident?.lat) ?? 0;
    const fallbackLng = parseValidCoord(fallbackIncident?.lng) ?? 0;
    const fallbackAddr = String(fallbackIncident?.address_text || '').trim();

    if (!fallbackIncident?.id) {
      return { lat: fallbackLat, lng: fallbackLng, addressText: fallbackAddr };
    }

    try {
      const detail = await Promise.race([
        this.getIncidentDetail(fallbackIncident.id),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
      ]);
      if (detail) {
        const tracks = Array.isArray(detail.tracks) ? detail.tracks : [];
        const reporterId = Number(detail.incident?.reporter_user_id || fallbackIncident.reporter_user_id || 0);
        const reporterTracks = tracks
          .filter((t) => {
            const hasCoords = parseValidCoord(t?.lat) !== null && parseValidCoord(t?.lng) !== null;
            if (!hasCoords) return false;
            return reporterId > 0 ? Number(t?.user_id || reporterId) === reporterId : true;
          })
          .sort(
            (a, b) =>
              new Date(b.recorded_at || 0).getTime() - new Date(a.recorded_at || 0).getTime()
          );

        const latestTrack = reporterTracks[0];
        const freshLat =
          parseValidCoord(latestTrack?.lat) ??
          parseValidCoord(detail.incident?.lat) ??
          fallbackLat;
        const freshLng =
          parseValidCoord(latestTrack?.lng) ??
          parseValidCoord(detail.incident?.lng) ??
          fallbackLng;
        const freshAddr = String(detail.incident?.address_text || fallbackAddr).trim();
        return { lat: freshLat, lng: freshLng, addressText: freshAddr };
      }
    } catch {}

    return { lat: fallbackLat, lng: fallbackLng, addressText: fallbackAddr };
  },

  /** Dedicated 2-tone Hi-Lo SOS siren + Thai spoken summary for rescue volunteers. */
  async speakSosVolunteerAlert(briefText: string, incidentId?: number): Promise<void> {
    const text = (briefText || '').trim();
    if (!text) return;
    try {
      await SosAlertSoundService.playSosSirenAndSpeak(
        text,
        incidentId && incidentId > 0 ? `sos_inc_${incidentId}_sos_nearby_alert` : undefined
      );
    } catch {}
  },

  /** Rule 45: Start foreground 5-second live GPS ping while SOS case stays active; stops immediately on close. */
  async startSosGpsHeartbeat(
    incidentId: number,
    onPingUpdate?: (coords: { lat: number; lng: number; stopped: boolean }) => void
  ): Promise<void> {
    this.stopSosGpsHeartbeat();
    activeTrackingIncidentId = incidentId;

    const sendOnePing = async () => {
      if (activeTrackingIncidentId !== incidentId) return;
      try {
        let lat: number | null = null;
        let lng: number | null = null;
        let accuracy: number | null = null;

        if (Platform.OS === 'web') {
          if (typeof navigator !== 'undefined' && navigator.geolocation) {
            const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
              navigator.geolocation.getCurrentPosition(resolve, reject, {
                enableHighAccuracy: true,
                timeout: 4000,
              })
            ).catch(() => null);
            if (pos) {
              lat = pos.coords.latitude;
              lng = pos.coords.longitude;
              accuracy = pos.coords.accuracy ?? null;
            }
          }
        } else {
          const perm = await Location.requestForegroundPermissionsAsync();
          if (perm.status === 'granted') {
            const pos = await Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.High,
            }).catch(() => null);
            if (pos) {
              lat = pos.coords.latitude;
              lng = pos.coords.longitude;
              accuracy = pos.coords.accuracy ?? null;
            }
          }
        }

        if (lat !== null && lng !== null) {
          const res = await this.pushLocationPing(incidentId, lat, lng, accuracy);
          onPingUpdate?.({ lat, lng, stopped: res.stopped });
          if (res.stopped) {
            this.stopSosGpsHeartbeat();
          }
        }
      } catch {}
    };

    await sendOnePing();
    activeGpsTimer = setInterval(sendOnePing, SOS_GPS_INTERVAL_MS);
  },

  stopSosGpsHeartbeat(): void {
    activeTrackingIncidentId = null;
    if (activeGpsTimer) {
      clearInterval(activeGpsTimer);
      activeGpsTimer = null;
    }
  },

  // --- DUMRI BACK Admin Oversight ---
  async adminListIncidents(statusFilter = 'all'): Promise<SosIncidentRecord[]> {
    const { data, error } = await supabase.rpc('fn_admin_sos_oversight_list', {
      p_status: statusFilter === 'all' ? null : statusFilter,
    });
    if (error) throw new Error(error.message);
    return Array.isArray(data) ? (data as SosIncidentRecord[]) : [];
  },

  async adminFlagFalseAlarmBan(incidentId: number, reason?: string) {
    const { data, error } = await supabase.rpc('fn_admin_sos_flag_false_alarm_ban', {
      p_incident_id: incidentId,
      p_reason: reason || 'แจ้งเหตุเท็จ/ป่วนระบบฉุกเฉิน (กฎข้อ 43)',
    });
    if (error) throw new Error(error.message);
    return data as { ok: boolean; legal_hold: boolean };
  },

  async adminPurgeExpiredPdpa(): Promise<number> {
    const { data, error } = await supabase.rpc('fn_admin_purge_expired_sos_pdpa');
    if (error) throw new Error(error.message);
    return Number(data || 0);
  },
};
