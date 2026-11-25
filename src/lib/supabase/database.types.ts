/**
 * Database types for the schema in supabase/migrations (0001–0005).
 *
 * Hand-written to match `supabase gen types typescript` output. Insert/Update
 * types list ONLY the columns the `authenticated` role has been GRANTed, so
 * TypeScript catches attempts to write server-controlled columns (is_demo,
 * created_by, completed_at, actor_id, ...) before the database rejects them.
 *
 * If the schema changes, update this file (or regenerate it with the CLI).
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type AppRole = "admin" | "staff";

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          email: string;
          full_name: string;
          role: AppRole;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: {
          full_name?: string;
          role?: AppRole;
          is_active?: boolean;
        };
        Relationships: [];
      };
      contacts: {
        Row: {
          id: string;
          first_name: string;
          last_name: string;
          email: string;
          phone: string;
          company: string;
          job_title: string;
          stage: string;
          source: string;
          owner_id: string | null;
          deal_value: number;
          last_contacted_at: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
          is_demo: boolean;
        };
        Insert: {
          first_name: string;
          last_name?: string;
          email?: string;
          phone?: string;
          company?: string;
          job_title?: string;
          stage?: string;
          source?: string;
          owner_id?: string | null;
          deal_value?: number;
        };
        Update: {
          first_name?: string;
          last_name?: string;
          email?: string;
          phone?: string;
          company?: string;
          job_title?: string;
          stage?: string;
          source?: string;
          owner_id?: string | null;
          deal_value?: number;
        };
        Relationships: [
          {
            foreignKeyName: "contacts_owner_id_fkey";
            columns: ["owner_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      contact_notes: {
        Row: {
          id: string;
          contact_id: string;
          content: string;
          author_id: string | null;
          created_at: string;
          is_demo: boolean;
        };
        Insert: {
          contact_id: string;
          content: string;
        };
        Update: never;
        Relationships: [
          {
            foreignKeyName: "contact_notes_contact_id_fkey";
            columns: ["contact_id"];
            isOneToOne: false;
            referencedRelation: "contacts";
            referencedColumns: ["id"];
          },
        ];
      };
      tasks: {
        Row: {
          id: string;
          title: string;
          description: string;
          type: string;
          priority: string;
          due_date: string;
          completed: boolean;
          completed_at: string | null;
          contact_id: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
          is_demo: boolean;
        };
        Insert: {
          title: string;
          description?: string;
          type?: string;
          priority?: string;
          due_date: string;
          contact_id?: string | null;
          completed?: boolean;
        };
        Update: {
          title?: string;
          description?: string;
          type?: string;
          priority?: string;
          due_date?: string;
          contact_id?: string | null;
          completed?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: "tasks_contact_id_fkey";
            columns: ["contact_id"];
            isOneToOne: false;
            referencedRelation: "contacts";
            referencedColumns: ["id"];
          },
        ];
      };
      activities: {
        Row: {
          id: string;
          type: string;
          description: string;
          contact_id: string | null;
          actor_id: string | null;
          created_at: string;
          is_demo: boolean;
        };
        Insert: never;
        Update: never;
        Relationships: [
          {
            foreignKeyName: "activities_contact_id_fkey";
            columns: ["contact_id"];
            isOneToOne: false;
            referencedRelation: "contacts";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      is_active_user: { Args: Record<string, never>; Returns: boolean };
      is_admin: { Args: Record<string, never>; Returns: boolean };
      log_interaction: {
        Args: { p_contact_id: string; p_type: "email_sent" | "call_logged" | "meeting_held" };
        Returns: undefined;
      };
      reset_demo_data: { Args: Record<string, never>; Returns: undefined };
      remove_demo_data: { Args: Record<string, never>; Returns: undefined };
      /** Admin only. p_confirm must be exactly "DELETE ALL CRM DATA". */
      clear_all_crm_data: { Args: { p_confirm: string }; Returns: undefined };
      /** Admin only. All-or-nothing import of a JSON backup (migration 0006). */
      import_crm_backup: { Args: { p_payload: Json }; Returns: Json };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};

export type Tables<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Row"];
