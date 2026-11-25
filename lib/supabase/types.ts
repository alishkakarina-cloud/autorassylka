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
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      businesses: {
        Row: {
          address: string | null
          category: string | null
          city: string | null
          country: string
          dgis_id: string | null
          email: string | null
          enriched_at: string | null
          google_place_id: string | null
          id: string
          instagram: string | null
          instagram_enriched_at: string | null
          instagram_followers: number | null
          lat: number | null
          lng: number | null
          name: string
          phone: string | null
          phone_is_mobile: boolean
          rating: number | null
          reviews_count: number | null
          scraped_at: string
          source_urls: Json
          sources: string[]
          website: string | null
          website_domain: string | null
        }
        Insert: {
          address?: string | null
          category?: string | null
          city?: string | null
          country: string
          dgis_id?: string | null
          email?: string | null
          enriched_at?: string | null
          google_place_id?: string | null
          id?: string
          instagram?: string | null
          instagram_enriched_at?: string | null
          instagram_followers?: number | null
          lat?: number | null
          lng?: number | null
          name: string
          phone?: string | null
          phone_is_mobile?: boolean
          rating?: number | null
          reviews_count?: number | null
          scraped_at?: string
          source_urls?: Json
          sources?: string[]
          website?: string | null
          website_domain?: string | null
        }
        Update: {
          address?: string | null
          category?: string | null
          city?: string | null
          country?: string
          dgis_id?: string | null
          email?: string | null
          enriched_at?: string | null
          google_place_id?: string | null
          id?: string
          instagram?: string | null
          instagram_enriched_at?: string | null
          instagram_followers?: number | null
          lat?: number | null
          lng?: number | null
          name?: string
          phone?: string | null
          phone_is_mobile?: boolean
          rating?: number | null
          reviews_count?: number | null
          scraped_at?: string
          source_urls?: Json
          sources?: string[]
          website?: string | null
          website_domain?: string | null
        }
        Relationships: []
      }
      leads: {
        Row: {
          business_id: string
          created_at: string
          id: string
          notes: string | null
          owner_id: string
          search_id: string | null
          status: string
        }
        Insert: {
          business_id: string
          created_at?: string
          id?: string
          notes?: string | null
          owner_id: string
          search_id?: string | null
          status?: string
        }
        Update: {
          business_id?: string
          created_at?: string
          id?: string
          notes?: string | null
          owner_id?: string
          search_id?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "leads_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "my_leads"
            referencedColumns: ["business_id"]
          },
          {
            foreignKeyName: "leads_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_search_id_fkey"
            columns: ["search_id"]
            isOneToOne: false
            referencedRelation: "searches"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          access_until: string | null
          created_at: string
          email: string
          full_name: string | null
          id: string
          is_blocked: boolean
          max_email_accounts: number
          max_leads_month: number
          max_messages_day: number
          max_wa_accounts: number
          role: string
          tariff_name: string
        }
        Insert: {
          access_until?: string | null
          created_at?: string
          email: string
          full_name?: string | null
          id: string
          is_blocked?: boolean
          max_email_accounts?: number
          max_leads_month?: number
          max_messages_day?: number
          max_wa_accounts?: number
          role?: string
          tariff_name?: string
        }
        Update: {
          access_until?: string | null
          created_at?: string
          email?: string
          full_name?: string | null
          id?: string
          is_blocked?: boolean
          max_email_accounts?: number
          max_leads_month?: number
          max_messages_day?: number
          max_wa_accounts?: number
          role?: string
          tariff_name?: string
        }
        Relationships: []
      }
      search_cache: {
        Row: {
          business_ids: string[]
          city_norm: string | null
          collect_limit: number
          country: string | null
          id: string
          niche_norm: string | null
          scraped_at: string
          source: string | null
        }
        Insert: {
          business_ids: string[]
          city_norm?: string | null
          collect_limit?: number
          country?: string | null
          id?: string
          niche_norm?: string | null
          scraped_at?: string
          source?: string | null
        }
        Update: {
          business_ids?: string[]
          city_norm?: string | null
          collect_limit?: number
          country?: string | null
          id?: string
          niche_norm?: string | null
          scraped_at?: string
          source?: string | null
        }
        Relationships: []
      }
      searches: {
        Row: {
          added_count: number
          cancel_requested: boolean
          city: string
          claimed_at: string | null
          country: string
          created_at: string
          error: string | null
          filters: Json
          finished_at: string | null
          found_count: number
          heartbeat_at: string | null
          id: string
          max_leads: number
          niche: string
          note: string | null
          owner_id: string
          sources: string[]
          started_at: string | null
          status: string
        }
        Insert: {
          added_count?: number
          cancel_requested?: boolean
          city: string
          claimed_at?: string | null
          country: string
          created_at?: string
          error?: string | null
          filters?: Json
          finished_at?: string | null
          found_count?: number
          heartbeat_at?: string | null
          id?: string
          max_leads: number
          niche: string
          note?: string | null
          owner_id: string
          sources: string[]
          started_at?: string | null
          status?: string
        }
        Update: {
          added_count?: number
          cancel_requested?: boolean
          city?: string
          claimed_at?: string | null
          country?: string
          created_at?: string
          error?: string | null
          filters?: Json
          finished_at?: string | null
          found_count?: number
          heartbeat_at?: string | null
          id?: string
          max_leads?: number
          niche?: string
          note?: string | null
          owner_id?: string
          sources?: string[]
          started_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "searches_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      wa_accounts: {
        Row: {
          connect_started_at: string
          connected_at: string | null
          created_at: string | null
          daily_limit: number
          delete_requested: boolean
          id: string
          instance_name: string | null
          label: string | null
          last_error: string | null
          owner_id: string
          phone: string | null
          qr_base64: string | null
          qr_updated_at: string | null
          status: string
        }
        Insert: {
          connect_started_at?: string
          connected_at?: string | null
          created_at?: string | null
          daily_limit?: number
          delete_requested?: boolean
          id?: string
          instance_name?: string | null
          label?: string | null
          last_error?: string | null
          owner_id: string
          phone?: string | null
          qr_base64?: string | null
          qr_updated_at?: string | null
          status?: string
        }
        Update: {
          connect_started_at?: string
          connected_at?: string | null
          created_at?: string | null
          daily_limit?: number
          delete_requested?: boolean
          id?: string
          instance_name?: string | null
          label?: string | null
          last_error?: string | null
          owner_id?: string
          phone?: string | null
          qr_base64?: string | null
          qr_updated_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "wa_accounts_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      my_leads: {
        Row: {
          address: string | null
          business_id: string | null
          category: string | null
          city: string | null
          country: string | null
          created_at: string | null
          email: string | null
          instagram: string | null
          instagram_followers: number | null
          lead_id: string | null
          lead_status: string | null
          name: string | null
          notes: string | null
          owner_id: string | null
          phone: string | null
          phone_is_mobile: boolean | null
          rating: number | null
          reviews_count: number | null
          search_id: string | null
          sources: string[] | null
          website: string | null
        }
        Relationships: [
          {
            foreignKeyName: "leads_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_search_id_fkey"
            columns: ["search_id"]
            isOneToOne: false
            referencedRelation: "searches"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      claim_next_search: {
        Args: never
        Returns: {
          added_count: number
          cancel_requested: boolean
          city: string
          claimed_at: string | null
          country: string
          created_at: string
          error: string | null
          filters: Json
          finished_at: string | null
          found_count: number
          heartbeat_at: string | null
          id: string
          max_leads: number
          niche: string
          note: string | null
          owner_id: string
          sources: string[]
          started_at: string | null
          status: string
        }[]
        SetofOptions: {
          from: "*"
          to: "searches"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      has_access: { Args: never; Returns: boolean }
      has_lead_for_business: { Args: { p_business: string }; Returns: boolean }
      is_admin: { Args: never; Returns: boolean }
      lead_quota_left: { Args: { p_owner: string }; Returns: number }
      wa_slots_left: { Args: never; Returns: number }
    }
    Enums: {
      [_ in never]: never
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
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
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
