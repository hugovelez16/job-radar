export type Ats = "greenhouse" | "lever" | "ashby" | "workable" | "workday" | "successfactors";

export interface OfertaNormalizada {
  ats: Ats;
  slug: string;
  idExterno: string;
  titulo: string;
  texto: string;
  ubicacion: string;
  url: string;
  sueldo?: string;
  fechaPublicacion?: Date;
}
