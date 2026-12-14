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
          ai_error: string | null
          ai_hook: string | null
          ai_researched_at: string | null
          ai_score: number | null
          ai_summary: Json | null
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
        ComputedFields: never
        Insert: {
          address?: string | null
          ai_error?: string | null
          ai_hook?: string | null
          ai_researched_at?: string | null
          ai_score?: number | null
          ai_summary?: Json | null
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
          ai_error?: string | null
          ai_hook?: string | null
          ai_researched_at?: string | null
          ai_score?: number | null
          ai_summary?: Json | null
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
      campaign_messages: {
        Row: {
          attempted_at: string | null
          attempts: number
          body: string
          campaign_id: string
          channel: string
          claimed_at: string | null
          created_at: string
          delivered_at: string | null
          email_account_id: string | null
          error: string | null
          id: string
          lead_id: string
          owner_id: string
          provider_id: string | null
          read_at: string | null
          sent_at: string | null
          status: string
          subject: string | null
          to_address: string
          unsubscribe_token: string | null
          wa_account_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempted_at?: string | null
          attempts?: number
          body: string
          campaign_id: string
          channel: string
          claimed_at?: string | null
          created_at?: string
          delivered_at?: string | null
          email_account_id?: string | null
          error?: string | null
          id?: string
          lead_id: string
          owner_id: string
          provider_id?: string | null
          read_at?: string | null
          sent_at?: string | null
          status?: string
          subject?: string | null
          to_address: string
          unsubscribe_token?: string | null
          wa_account_id?: string | null
        }
        Update: {
          attempted_at?: string | null
          attempts?: number
          body?: string
          campaign_id?: string
          channel?: string
          claimed_at?: string | null
          created_at?: string
          delivered_at?: string | null
          email_account_id?: string | null
          error?: string | null
          id?: string
          lead_id?: string
          owner_id?: string
          provider_id?: string | null
          read_at?: string | null
          sent_at?: string | null
          status?: string
          subject?: string | null
          to_address?: string
          unsubscribe_token?: string | null
          wa_account_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "campaign_messages_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_messages_email_account_id_fkey"
            columns: ["email_account_id"]
            isOneToOne: false
            referencedRelation: "email_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_messages_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_messages_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "my_leads"
            referencedColumns: ["lead_id"]
          },
          {
            foreignKeyName: "campaign_messages_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_messages_wa_account_id_fkey"
            columns: ["wa_account_id"]
            isOneToOne: false
            referencedRelation: "wa_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      campaigns: {
        Row: {
          both_mode: string
          channel: string
          country: string
          created_at: string
          days: number[]
          email_delay_max: number
          email_delay_min: number
          email_subject: string | null
          email_template: string | null
          finished_at: string | null
          hour_from: number
          hour_to: number
          id: string
          lead_filters: Json
          materialized_at: string | null
          name: string
          note: string | null
          owner_id: string
          search_ids: string[]
          start_at: string | null
          started_at: string | null
          status: string
          total: number
          wa_delay_max: number
          wa_delay_min: number
          wa_template: string | null
        }
        ComputedFields: never
        Insert: {
          both_mode?: string
          channel: string
          country: string
          created_at?: string
          days?: number[]
          email_delay_max?: number
          email_delay_min?: number
          email_subject?: string | null
          email_template?: string | null
          finished_at?: string | null
          hour_from?: number
          hour_to?: number
          id?: string
          lead_filters?: Json
          materialized_at?: string | null
          name: string
          note?: string | null
          owner_id: string
          search_ids?: string[]
          start_at?: string | null
          started_at?: string | null
          status?: string
          total?: number
          wa_delay_max?: number
          wa_delay_min?: number
          wa_template?: string | null
        }
        Update: {
          both_mode?: string
          channel?: string
          country?: string
          created_at?: string
          days?: number[]
          email_delay_max?: number
          email_delay_min?: number
          email_subject?: string | null
          email_template?: string | null
          finished_at?: string | null
          hour_from?: number
          hour_to?: number
          id?: string
          lead_filters?: Json
          materialized_at?: string | null
          name?: string
          note?: string | null
          owner_id?: string
          search_ids?: string[]
          start_at?: string | null
          started_at?: string | null
          status?: string
          total?: number
          wa_delay_max?: number
          wa_delay_min?: number
          wa_template?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "campaigns_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      email_accounts: {
        Row: {
          consecutive_errors: number
          created_at: string
          daily_limit: number
          from_email: string
          from_name: string
          id: string
          imap_checked_at: string | null
          imap_enabled: boolean
          imap_error: string | null
          imap_host: string | null
          imap_last_uid: number | null
          imap_port: number | null
          imap_secure: boolean | null
          imap_status: string | null
          imap_uidvalidity: number | null
          label: string | null
          last_error: string | null
          next_send_at: string | null
          owner_id: string
          paused_until: string | null
          smtp_host: string
          smtp_password_enc: string
          smtp_port: number
          smtp_secure: boolean
          smtp_user: string
          status: string
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          consecutive_errors?: number
          created_at?: string
          daily_limit?: number
          from_email: string
          from_name: string
          id?: string
          imap_checked_at?: string | null
          imap_enabled?: boolean
          imap_error?: string | null
          imap_host?: string | null
          imap_last_uid?: number | null
          imap_port?: number | null
          imap_secure?: boolean | null
          imap_status?: string | null
          imap_uidvalidity?: number | null
          label?: string | null
          last_error?: string | null
          next_send_at?: string | null
          owner_id: string
          paused_until?: string | null
          smtp_host: string
          smtp_password_enc: string
          smtp_port: number
          smtp_secure: boolean
          smtp_user: string
          status?: string
          verified_at?: string | null
        }
        Update: {
          consecutive_errors?: number
          created_at?: string
          daily_limit?: number
          from_email?: string
          from_name?: string
          id?: string
          imap_checked_at?: string | null
          imap_enabled?: boolean
          imap_error?: string | null
          imap_host?: string | null
          imap_last_uid?: number | null
          imap_port?: number | null
          imap_secure?: boolean | null
          imap_status?: string | null
          imap_uidvalidity?: number | null
          label?: string | null
          last_error?: string | null
          next_send_at?: string | null
          owner_id?: string
          paused_until?: string | null
          smtp_host?: string
          smtp_password_enc?: string
          smtp_port?: number
          smtp_secure?: boolean
          smtp_user?: string
          status?: string
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "email_accounts_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      global_stop_list: {
        Row: {
          created_at: string
          kind: string | null
          value: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          kind?: string | null
          value: string
        }
        Update: {
          created_at?: string
          kind?: string | null
          value?: string
        }
        Relationships: []
      }
      inbox_messages: {
        Row: {
          attachment_names: string[] | null
          attempted_at: string | null
          attempts: number
          body: string
          campaign_id: string | null
          campaign_message_id: string | null
          channel: string
          claimed_at: string | null
          counterpart: string
          created_at: string
          direction: string
          email_account_id: string | null
          error: string | null
          has_attachments: boolean
          id: string
          in_reply_to: string | null
          kind: string
          lead_id: string | null
          owner_id: string
          provider_id: string | null
          read_at: string | null
          sent_at: string | null
          status: string
          subject: string | null
          wa_account_id: string | null
        }
        ComputedFields: never
        Insert: {
          attachment_names?: string[] | null
          attempted_at?: string | null
          attempts?: number
          body: string
          campaign_id?: string | null
          campaign_message_id?: string | null
          channel: string
          claimed_at?: string | null
          counterpart: string
          created_at?: string
          direction: string
          email_account_id?: string | null
          error?: string | null
          has_attachments?: boolean
          id?: string
          in_reply_to?: string | null
          kind?: string
          lead_id?: string | null
          owner_id: string
          provider_id?: string | null
          read_at?: string | null
          sent_at?: string | null
          status?: string
          subject?: string | null
          wa_account_id?: string | null
        }
        Update: {
          attachment_names?: string[] | null
          attempted_at?: string | null
          attempts?: number
          body?: string
          campaign_id?: string | null
          campaign_message_id?: string | null
          channel?: string
          claimed_at?: string | null
          counterpart?: string
          created_at?: string
          direction?: string
          email_account_id?: string | null
          error?: string | null
          has_attachments?: boolean
          id?: string
          in_reply_to?: string | null
          kind?: string
          lead_id?: string | null
          owner_id?: string
          provider_id?: string | null
          read_at?: string | null
          sent_at?: string | null
          status?: string
          subject?: string | null
          wa_account_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inbox_messages_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inbox_messages_campaign_message_id_fkey"
            columns: ["campaign_message_id"]
            isOneToOne: false
            referencedRelation: "campaign_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inbox_messages_email_account_id_fkey"
            columns: ["email_account_id"]
            isOneToOne: false
            referencedRelation: "email_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inbox_messages_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inbox_messages_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "my_leads"
            referencedColumns: ["lead_id"]
          },
          {
            foreignKeyName: "inbox_messages_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inbox_messages_wa_account_id_fkey"
            columns: ["wa_account_id"]
            isOneToOne: false
            referencedRelation: "wa_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          ai_error: string | null
          ai_hook: string | null
          ai_researched_at: string | null
          ai_score: number | null
          ai_summary: Json | null
          business_id: string
          created_at: string
          id: string
          notes: string | null
          owner_id: string
          search_id: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          ai_error?: string | null
          ai_hook?: string | null
          ai_researched_at?: string | null
          ai_score?: number | null
          ai_summary?: Json | null
          business_id: string
          created_at?: string
          id?: string
          notes?: string | null
          owner_id: string
          search_id?: string | null
          status?: string
        }
        Update: {
          ai_error?: string | null
          ai_hook?: string | null
          ai_researched_at?: string | null
          ai_score?: number | null
          ai_summary?: Json | null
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
        ComputedFields: never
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
        ComputedFields: never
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
          ai_research: boolean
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
          offer: string | null
          ai_queries: Json | null
          owner_id: string
          sources: string[]
          started_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          added_count?: number
          ai_research?: boolean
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
          offer?: string | null
          ai_queries?: Json | null
          owner_id: string
          sources: string[]
          started_at?: string | null
          status?: string
        }
        Update: {
          added_count?: number
          ai_research?: boolean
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
          offer?: string | null
          ai_queries?: Json | null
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
      stop_list: {
        Row: {
          created_at: string
          id: string
          kind: string | null
          owner_id: string
          reason: string | null
          value: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          kind?: string | null
          owner_id: string
          reason?: string | null
          value: string
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string | null
          owner_id?: string
          reason?: string | null
          value?: string
        }
        Relationships: [
          {
            foreignKeyName: "stop_list_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      usage_daily: {
        Row: {
          account_id: string
          account_kind: string
          day: string
          owner_id: string
          sent: number
        }
        ComputedFields: never
        Insert: {
          account_id: string
          account_kind: string
          day: string
          owner_id: string
          sent?: number
        }
        Update: {
          account_id?: string
          account_kind?: string
          day?: string
          owner_id?: string
          sent?: number
        }
        Relationships: [
          {
            foreignKeyName: "usage_daily_owner_id_fkey"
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
          consecutive_errors: number
          created_at: string | null
          daily_limit: number
          delete_requested: boolean
          id: string
          instance_name: string | null
          label: string | null
          last_error: string | null
          next_send_at: string | null
          owner_id: string
          paused_until: string | null
          phone: string | null
          qr_base64: string | null
          qr_updated_at: string | null
          status: string
          warmup_started_at: string | null
        }
        ComputedFields: never
        Insert: {
          connect_started_at?: string
          connected_at?: string | null
          consecutive_errors?: number
          created_at?: string | null
          daily_limit?: number
          delete_requested?: boolean
          id?: string
          instance_name?: string | null
          label?: string | null
          last_error?: string | null
          next_send_at?: string | null
          owner_id: string
          paused_until?: string | null
          phone?: string | null
          qr_base64?: string | null
          qr_updated_at?: string | null
          status?: string
          warmup_started_at?: string | null
        }
        Update: {
          connect_started_at?: string
          connected_at?: string | null
          consecutive_errors?: number
          created_at?: string | null
          daily_limit?: number
          delete_requested?: boolean
          id?: string
          instance_name?: string | null
          label?: string | null
          last_error?: string | null
          next_send_at?: string | null
          owner_id?: string
          paused_until?: string | null
          phone?: string | null
          qr_base64?: string | null
          qr_updated_at?: string | null
          status?: string
          warmup_started_at?: string | null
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
      inbox_threads: {
        Row: {
          account_id: string | null
          campaign_id: string | null
          channel: string | null
          counterpart: string | null
          last_at: string | null
          last_body: string | null
          last_direction: string | null
          lead_id: string | null
          lead_name: string | null
          owner_id: string | null
          unread_count: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "inbox_messages_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      my_leads: {
        Row: {
          address: string | null
          ai_hook: string | null
          ai_researched_at: string | null
          ai_score: number | null
          ai_summary: Json | null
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
        ComputedFields: never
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
      account_stats: {
        Args: { p_owner: string }
        Returns: {
          account_id: string
          email: string
          kind: string
          label: string
          limit_today: number
          phone: string
          sent_today: number
          status: string
        }[]
      }
      admin_summary: {
        Args: Record<PropertyKey, never>
        Returns: {
          active_campaigns: number
          email: string
          email_accounts: number
          full_name: string
          owner_id: string
          replies_30d: number
          sent_30d: number
          sent_today: number
          wa_numbers: number
        }[]
      }
      ai_research_queue: {
        Args: { p_limit: number }
        Returns: {
          address: string | null
          ai_error: string | null
          ai_hook: string | null
          ai_researched_at: string | null
          ai_score: number | null
          ai_summary: Json | null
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
        }[]
        SetofOptions: {
          from: "*"
          to: "businesses"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      bump_usage: {
        Args: {
          p_account: string
          p_day: string
          p_kind: string
          p_owner: string
        }
        Returns: number
      }
      campaign_stats: {
        Args: { p_owner: string }
        Returns: {
          campaign_id: string
          delivered: number
          failed: number
          name: string
          pending: number
          read: number
          replied: number
          reply_rate: number
          sent: number
          skipped: number
          status: string
          total: number
          unsubscribed: number
        }[]
      }
      claim_next_message: {
        Args: {
          p_account: string
          p_account_limit?: number
          p_campaigns?: string[]
          p_channel: string
          p_day?: string
          p_now?: string
          p_owner: string
        }
        Returns: {
          attempted_at: string | null
          attempts: number
          body: string
          campaign_id: string
          channel: string
          claimed_at: string | null
          created_at: string
          delivered_at: string | null
          email_account_id: string | null
          error: string | null
          id: string
          lead_id: string
          owner_id: string
          provider_id: string | null
          read_at: string | null
          sent_at: string | null
          status: string
          subject: string | null
          to_address: string
          unsubscribe_token: string | null
          wa_account_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "campaign_messages"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      claim_next_search: {
        Args: Record<PropertyKey, never>
        Returns: {
          added_count: number
          ai_research: boolean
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
      claim_queued_replies: {
        Args: { p_limit?: number; p_now?: string; p_owners?: string[] }
        Returns: {
          attachment_names: string[] | null
          attempted_at: string | null
          attempts: number
          body: string
          campaign_id: string | null
          campaign_message_id: string | null
          channel: string
          claimed_at: string | null
          counterpart: string
          created_at: string
          direction: string
          email_account_id: string | null
          error: string | null
          has_attachments: boolean
          id: string
          in_reply_to: string | null
          kind: string
          lead_id: string | null
          owner_id: string
          provider_id: string | null
          read_at: string | null
          sent_at: string | null
          status: string
          subject: string | null
          wa_account_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "inbox_messages"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      finish_done_campaigns: { Args: { p_owners?: string[] }; Returns: number }
      has_access: { Args: Record<PropertyKey, never>; Returns: boolean }
      has_lead_for_business: { Args: { p_business: string }; Returns: boolean }
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_stopped: {
        Args: { p_owner: string; p_value: string }
        Returns: boolean
      }
      lead_quota_left: { Args: { p_owner: string }; Returns: number }
      mark_message_sent: {
        Args: { p_day: string; p_message: string; p_next_send_at: string }
        Returns: boolean
      }
      messages_sent_today: {
        Args: { p_day: string; p_owner: string }
        Returns: number
      }
      release_stuck_messages: { Args: { p_owners?: string[] }; Returns: number }
      release_stuck_replies: { Args: { p_owners?: string[] }; Returns: number }
      skip_cancelled_messages: {
        Args: { p_owners?: string[] }
        Returns: number
      }
      skip_stopped_messages: { Args: { p_owner: string }; Returns: number }
      stop_error_text: {
        Args: { p_owner: string; p_value: string }
        Returns: string
      }
      stop_value_norm: { Args: { v: string }; Returns: string }
      wa_slots_left: { Args: Record<PropertyKey, never>; Returns: number }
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
