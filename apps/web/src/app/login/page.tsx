export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<{ error?: string }>;
}

export default async function LoginPage({ searchParams }: Props) {
  const { error } = await searchParams;

  return (
    <main>
      <h1>Acceso</h1>
      <form method="POST" action="/api/login">
        <label htmlFor="codigo">Codigo de acceso</label>
        <input
          id="codigo"
          name="codigo"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          autoFocus
        />
        <button type="submit">Entrar</button>
        {error ? <p role="alert">Codigo no valido</p> : null}
      </form>
    </main>
  );
}
