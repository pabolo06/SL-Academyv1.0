export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.4"
  }
  public: {
    Tables: {
      audit_logs: {
        Row: {
          created_at: string
          details: Json | null
          event_description: string
          event_type: string
          hospital_id: string | null
          id: string
          ip_address: string | null
          timestamp: string
          user_agent: string | null
          user_id: string | null
        }
        Insert: {
          created_at?: string
          details?: Json | null
          event_description: string
          event_type: string
          hospital_id?: string | null
          id?: string
          ip_address?: string | null
          timestamp?: string
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          created_at?: string
          details?: Json | null
          event_description?: string
          event_type?: string
          hospital_id?: string | null
          id?: string
          ip_address?: string | null
          timestamp?: string
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_hospital_id_fkey"
            columns: ["hospital_id"]
            isOneToOne: false
            referencedRelation: "hospitals"
            referencedColumns: ["id"]
          },
        ]
      }
      burnout_alerts: {
        Row: {
          created_at: string | null
          doctor_id: string
          hospital_id: string
          id: string
          is_acknowledged: boolean
          risk_level: string
          triggers: string[]
        }
        Insert: {
          created_at?: string | null
          doctor_id: string
          hospital_id: string
          id?: string
          is_acknowledged?: boolean
          risk_level: string
          triggers?: string[]
        }
        Update: {
          created_at?: string | null
          doctor_id?: string
          hospital_id?: string
          id?: string
          is_acknowledged?: boolean
          risk_level?: string
          triggers?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "burnout_alerts_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "burnout_alerts_hospital_id_fkey"
            columns: ["hospital_id"]
            isOneToOne: false
            referencedRelation: "hospitals"
            referencedColumns: ["id"]
          },
        ]
      }
      clinical_alerts: {
        Row: {
          created_at: string | null
          hospital_id: string
          id: string
          is_read: boolean
          severity: Database["public"]["Enums"]["alert_severity"]
          source: string
          summary: string | null
          title: string
          track_id: string | null
          url: string | null
        }
        Insert: {
          created_at?: string | null
          hospital_id: string
          id?: string
          is_read?: boolean
          severity?: Database["public"]["Enums"]["alert_severity"]
          source: string
          summary?: string | null
          title: string
          track_id?: string | null
          url?: string | null
        }
        Update: {
          created_at?: string | null
          hospital_id?: string
          id?: string
          is_read?: boolean
          severity?: Database["public"]["Enums"]["alert_severity"]
          source?: string
          summary?: string | null
          title?: string
          track_id?: string | null
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "clinical_alerts_hospital_id_fkey"
            columns: ["hospital_id"]
            isOneToOne: false
            referencedRelation: "hospitals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clinical_alerts_track_id_fkey"
            columns: ["track_id"]
            isOneToOne: false
            referencedRelation: "tracks"
            referencedColumns: ["id"]
          },
        ]
      }
      doubts: {
        Row: {
          ai_summary: string | null
          answer: string | null
          answered_at: string | null
          answered_by: string | null
          answered_by_name: string | null
          created_at: string | null
          deleted_at: string | null
          id: string
          image_url: string | null
          lesson_id: string
          profile_id: string
          status: Database["public"]["Enums"]["doubt_status"] | null
          text: string
        }
        Insert: {
          ai_summary?: string | null
          answer?: string | null
          answered_at?: string | null
          answered_by?: string | null
          answered_by_name?: string | null
          created_at?: string | null
          deleted_at?: string | null
          id?: string
          image_url?: string | null
          lesson_id: string
          profile_id: string
          status?: Database["public"]["Enums"]["doubt_status"] | null
          text: string
        }
        Update: {
          ai_summary?: string | null
          answer?: string | null
          answered_at?: string | null
          answered_by?: string | null
          answered_by_name?: string | null
          created_at?: string | null
          deleted_at?: string | null
          id?: string
          image_url?: string | null
          lesson_id?: string
          profile_id?: string
          status?: Database["public"]["Enums"]["doubt_status"] | null
          text?: string
        }
        Relationships: [
          {
            foreignKeyName: "doubts_answered_by_fkey"
            columns: ["answered_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "doubts_lesson_id_fkey"
            columns: ["lesson_id"]
            isOneToOne: false
            referencedRelation: "lessons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "doubts_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      hospital_integrations: {
        Row: {
          auth_token: string
          created_at: string | null
          hospital_id: string
          id: string
          is_active: boolean
          label: string
          updated_at: string | null
          webhook_url: string
        }
        Insert: {
          auth_token: string
          created_at?: string | null
          hospital_id: string
          id?: string
          is_active?: boolean
          label?: string
          updated_at?: string | null
          webhook_url: string
        }
        Update: {
          auth_token?: string
          created_at?: string | null
          hospital_id?: string
          id?: string
          is_active?: boolean
          label?: string
          updated_at?: string | null
          webhook_url?: string
        }
        Relationships: [
          {
            foreignKeyName: "hospital_integrations_hospital_id_fkey"
            columns: ["hospital_id"]
            isOneToOne: false
            referencedRelation: "hospitals"
            referencedColumns: ["id"]
          },
        ]
      }
      hospitals: {
        Row: {
          created_at: string | null
          deleted_at: string | null
          id: string
          name: string
        }
        Insert: {
          created_at?: string | null
          deleted_at?: string | null
          id?: string
          name: string
        }
        Update: {
          created_at?: string | null
          deleted_at?: string | null
          id?: string
          name?: string
        }
        Relationships: []
      }
      indicators: {
        Row: {
          category: string
          created_at: string | null
          deleted_at: string | null
          hospital_id: string
          id: string
          name: string
          reference_date: string
          value: number
        }
        Insert: {
          category: string
          created_at?: string | null
          deleted_at?: string | null
          hospital_id: string
          id?: string
          name: string
          reference_date: string
          value: number
        }
        Update: {
          category?: string
          created_at?: string | null
          deleted_at?: string | null
          hospital_id?: string
          id?: string
          name?: string
          reference_date?: string
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "indicators_hospital_id_fkey"
            columns: ["hospital_id"]
            isOneToOne: false
            referencedRelation: "hospitals"
            referencedColumns: ["id"]
          },
        ]
      }
      lesson_feedbacks: {
        Row: {
          comment: string | null
          created_at: string
          id: string
          lesson_id: string
          rating: number
          user_id: string
        }
        Insert: {
          comment?: string | null
          created_at?: string
          id?: string
          lesson_id: string
          rating: number
          user_id: string
        }
        Update: {
          comment?: string | null
          created_at?: string
          id?: string
          lesson_id?: string
          rating?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lesson_feedbacks_lesson_id_fkey"
            columns: ["lesson_id"]
            isOneToOne: false
            referencedRelation: "lessons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lesson_feedbacks_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      lessons: {
        Row: {
          created_at: string | null
          deleted_at: string | null
          description: string | null
          duration_seconds: number
          embedding: string | null
          id: string
          position: number
          title: string
          track_id: string
          video_url: string
        }
        Insert: {
          created_at?: string | null
          deleted_at?: string | null
          description?: string | null
          duration_seconds: number
          embedding?: string | null
          id?: string
          position: number
          title: string
          track_id: string
          video_url: string
        }
        Update: {
          created_at?: string | null
          deleted_at?: string | null
          description?: string | null
          duration_seconds?: number
          embedding?: string | null
          id?: string
          position?: number
          title?: string
          track_id?: string
          video_url?: string
        }
        Relationships: [
          {
            foreignKeyName: "lessons_track_id_fkey"
            columns: ["track_id"]
            isOneToOne: false
            referencedRelation: "tracks"
            referencedColumns: ["id"]
          },
        ]
      }
      micro_learning_tasks: {
        Row: {
          created_at: string | null
          doctor_id: string
          due_date: string | null
          hospital_id: string
          id: string
          status: string
          track_id: string
        }
        Insert: {
          created_at?: string | null
          doctor_id: string
          due_date?: string | null
          hospital_id: string
          id?: string
          status?: string
          track_id: string
        }
        Update: {
          created_at?: string | null
          doctor_id?: string
          due_date?: string | null
          hospital_id?: string
          id?: string
          status?: string
          track_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "micro_learning_tasks_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "micro_learning_tasks_hospital_id_fkey"
            columns: ["hospital_id"]
            isOneToOne: false
            referencedRelation: "hospitals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "micro_learning_tasks_track_id_fkey"
            columns: ["track_id"]
            isOneToOne: false
            referencedRelation: "tracks"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          consent_timestamp: string | null
          created_at: string | null
          deleted_at: string | null
          display_name: string | null
          full_name: string
          hospital_id: string
          id: string
          is_focal_point: boolean | null
          role: Database["public"]["Enums"]["user_role"]
        }
        Insert: {
          consent_timestamp?: string | null
          created_at?: string | null
          deleted_at?: string | null
          display_name?: string | null
          full_name: string
          hospital_id: string
          id: string
          is_focal_point?: boolean | null
          role: Database["public"]["Enums"]["user_role"]
        }
        Update: {
          consent_timestamp?: string | null
          created_at?: string | null
          deleted_at?: string | null
          display_name?: string | null
          full_name?: string
          hospital_id?: string
          id?: string
          is_focal_point?: boolean | null
          role?: Database["public"]["Enums"]["user_role"]
        }
        Relationships: [
          {
            foreignKeyName: "profiles_hospital_id_fkey"
            columns: ["hospital_id"]
            isOneToOne: false
            referencedRelation: "hospitals"
            referencedColumns: ["id"]
          },
        ]
      }
      questions: {
        Row: {
          correct_option_index: number
          created_at: string | null
          deleted_at: string | null
          id: string
          lesson_id: string
          options: Json
          question_text: string
          type: Database["public"]["Enums"]["question_type"]
        }
        Insert: {
          correct_option_index: number
          created_at?: string | null
          deleted_at?: string | null
          id?: string
          lesson_id: string
          options: Json
          question_text: string
          type: Database["public"]["Enums"]["question_type"]
        }
        Update: {
          correct_option_index?: number
          created_at?: string | null
          deleted_at?: string | null
          id?: string
          lesson_id?: string
          options?: Json
          question_text?: string
          type?: Database["public"]["Enums"]["question_type"]
        }
        Relationships: [
          {
            foreignKeyName: "questions_lesson_id_fkey"
            columns: ["lesson_id"]
            isOneToOne: false
            referencedRelation: "lessons"
            referencedColumns: ["id"]
          },
        ]
      }
      schedule_slots: {
        Row: {
          created_at: string | null
          doctor_id: string
          id: string
          notes: string | null
          schedule_id: string
          shift: string
          slot_date: string
        }
        Insert: {
          created_at?: string | null
          doctor_id: string
          id?: string
          notes?: string | null
          schedule_id: string
          shift: string
          slot_date: string
        }
        Update: {
          created_at?: string | null
          doctor_id?: string
          id?: string
          notes?: string | null
          schedule_id?: string
          shift?: string
          slot_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "schedule_slots_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "schedule_slots_schedule_id_fkey"
            columns: ["schedule_id"]
            isOneToOne: false
            referencedRelation: "schedules"
            referencedColumns: ["id"]
          },
        ]
      }
      schedules: {
        Row: {
          created_at: string | null
          created_by: string | null
          hospital_id: string
          id: string
          required_track_id: string | null
          status: string | null
          updated_at: string | null
          week_start: string
        }
        Insert: {
          created_at?: string | null
          created_by?: string | null
          hospital_id: string
          id?: string
          required_track_id?: string | null
          status?: string | null
          updated_at?: string | null
          week_start: string
        }
        Update: {
          created_at?: string | null
          created_by?: string | null
          hospital_id?: string
          id?: string
          required_track_id?: string | null
          status?: string | null
          updated_at?: string | null
          week_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "schedules_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "schedules_hospital_id_fkey"
            columns: ["hospital_id"]
            isOneToOne: false
            referencedRelation: "hospitals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "schedules_required_track_id_fkey"
            columns: ["required_track_id"]
            isOneToOne: false
            referencedRelation: "tracks"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_swap_requests: {
        Row: {
          created_at: string | null
          hospital_id: string
          id: string
          reason: string | null
          requester_id: string
          reviewed_at: string | null
          reviewed_by: string | null
          slot_id: string
          status: Database["public"]["Enums"]["swap_status"]
          target_id: string
        }
        Insert: {
          created_at?: string | null
          hospital_id: string
          id?: string
          reason?: string | null
          requester_id: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          slot_id: string
          status?: Database["public"]["Enums"]["swap_status"]
          target_id: string
        }
        Update: {
          created_at?: string | null
          hospital_id?: string
          id?: string
          reason?: string | null
          requester_id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          slot_id?: string
          status?: Database["public"]["Enums"]["swap_status"]
          target_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shift_swap_requests_hospital_id_fkey"
            columns: ["hospital_id"]
            isOneToOne: false
            referencedRelation: "hospitals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_swap_requests_requester_id_fkey"
            columns: ["requester_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_swap_requests_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_swap_requests_slot_id_fkey"
            columns: ["slot_id"]
            isOneToOne: false
            referencedRelation: "schedule_slots"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_swap_requests_target_id_fkey"
            columns: ["target_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      test_attempts: {
        Row: {
          answers: Json
          completed_at: string | null
          created_at: string
          id: string
          lesson_id: string
          profile_id: string
          score: number
          started_at: string | null
          type: Database["public"]["Enums"]["question_type"]
        }
        Insert: {
          answers: Json
          completed_at?: string | null
          created_at?: string
          id?: string
          lesson_id: string
          profile_id: string
          score: number
          started_at?: string | null
          type: Database["public"]["Enums"]["question_type"]
        }
        Update: {
          answers?: Json
          completed_at?: string | null
          created_at?: string
          id?: string
          lesson_id?: string
          profile_id?: string
          score?: number
          started_at?: string | null
          type?: Database["public"]["Enums"]["question_type"]
        }
        Relationships: [
          {
            foreignKeyName: "test_attempts_lesson_id_fkey"
            columns: ["lesson_id"]
            isOneToOne: false
            referencedRelation: "lessons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "test_attempts_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      tracks: {
        Row: {
          created_at: string | null
          deleted_at: string | null
          description: string | null
          hospital_id: string
          id: string
          required_score: number | null
          title: string
        }
        Insert: {
          created_at?: string | null
          deleted_at?: string | null
          description?: string | null
          hospital_id: string
          id?: string
          required_score?: number | null
          title: string
        }
        Update: {
          created_at?: string | null
          deleted_at?: string | null
          description?: string | null
          hospital_id?: string
          id?: string
          required_score?: number | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "tracks_hospital_id_fkey"
            columns: ["hospital_id"]
            isOneToOne: false
            referencedRelation: "hospitals"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      get_hospital_users: {
        Args: never
        Returns: {
          created_at: string
          email: string
          full_name: string
          id: string
          is_focal_point: boolean
          role: string
        }[]
      }
      get_indicators_for_hospital: {
        Args: { p_hospital_id: string }
        Returns: {
          category: string
          created_at: string
          deleted_at: string
          hospital_id: string
          id: string
          name: string
          reference_date: string
          value: number
        }[]
      }
      get_tracks_for_hospital: {
        Args: { p_hospital_id: string }
        Returns: {
          created_at: string
          deleted_at: string
          description: string
          hospital_id: string
          id: string
          title: string
        }[]
      }
      is_manager: { Args: never; Returns: boolean }
      match_lessons: {
        Args: {
          hospital_id_param: string
          match_count?: number
          match_threshold?: number
          query_embedding: string
        }
        Returns: {
          description: string
          id: string
          similarity: number
          title: string
          track_id: string
          track_title: string
        }[]
      }
      user_hospital_id: { Args: never; Returns: string }
      user_role: {
        Args: never
        Returns: Database["public"]["Enums"]["user_role"]
      }
    }
    Enums: {
      alert_severity: "info" | "warning" | "critical"
      doubt_status: "pending" | "answered"
      question_type: "pre" | "post"
      swap_status: "pending" | "approved" | "rejected"
      user_role: "manager" | "doctor"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      alert_severity: ["info", "warning", "critical"],
      doubt_status: ["pending", "answered"],
      question_type: ["pre", "post"],
      swap_status: ["pending", "approved", "rejected"],
      user_role: ["manager", "doctor"],
    },
  },
} as const
