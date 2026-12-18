import { describe, expect, it } from "vitest";
import { urlDeRedireccion, type PeticionConOrigen } from "./redireccion";

function peticion(
  url = "http://localhost:3000/api/login",
  cabeceras: Record<string, string> = {},
): PeticionConOrigen {
  return {
    url,
    headers: new Headers(cabeceras),
  };
}

describe("urlDeRedireccion", () => {
  it("usa x-forwarded-host y x-forwarded-proto sobre request.url", () => {
    const req = peticion("http://localhost:3000/api/login", {
      "x-forwarded-host": "job-radar.home.internal",
      "x-forwarded-proto": "https",
    });

    expect(urlDeRedireccion(req, "/ofertas").toString()).toBe(
      "https://job-radar.home.internal/ofertas",
    );
    expect(urlDeRedireccion(req, "/login?error=1").toString()).toBe(
      "https://job-radar.home.internal/login?error=1",
    );
  });

  it("conserva el puerto explicito y normaliza el puerto por defecto", () => {
    const conPuerto = peticion("http://localhost:3000/api/login", {
      "x-forwarded-host": "job-radar.home.internal:8443",
      "x-forwarded-proto": "https",
    });
    expect(urlDeRedireccion(conPuerto, "/ofertas").toString()).toBe(
      "https://job-radar.home.internal:8443/ofertas",
    );

    const puertoPorDefecto = peticion("http://localhost:3000/api/login", {
      "x-forwarded-host": "job-radar.home.internal:443",
      "x-forwarded-proto": "https",
    });
    expect(urlDeRedireccion(puertoPorDefecto, "/ofertas").toString()).toBe(
      "https://job-radar.home.internal/ofertas",
    );
  });

  it("toma la primera entrada en listas separadas por coma de x-forwarded-host y x-forwarded-proto", () => {
    const req = peticion("http://localhost:3000/api/login", {
      "x-forwarded-host": "job-radar.home.internal, interno:3000",
      "x-forwarded-proto": "https, http",
    });

    expect(urlDeRedireccion(req, "/ofertas").toString()).toBe(
      "https://job-radar.home.internal/ofertas",
    );
  });

  it("normaliza x-forwarded-proto en mayusculas", () => {
    const req = peticion("http://localhost:3000/api/login", {
      "x-forwarded-host": "job-radar.home.internal",
      "x-forwarded-proto": "HTTPS",
    });

    expect(urlDeRedireccion(req, "/ofertas").toString()).toBe(
      "https://job-radar.home.internal/ofertas",
    );
  });

  it("usa host cuando no hay x-forwarded-host", () => {
    const req = peticion("http://localhost:3000/api/login", {
      host: "job-radar.home.internal",
      "x-forwarded-proto": "https",
    });

    expect(urlDeRedireccion(req, "/ofertas").toString()).toBe(
      "https://job-radar.home.internal/ofertas",
    );
  });

  it("prioriza x-forwarded-host frente a host", () => {
    const req = peticion("http://localhost:3000/api/login", {
      "x-forwarded-host": "publico.home.internal",
      host: "interno.local:3000",
      "x-forwarded-proto": "https",
    });

    expect(urlDeRedireccion(req, "/ofertas").toString()).toBe(
      "https://publico.home.internal/ofertas",
    );
  });

  it("cae a host si x-forwarded-host esta vacio o solo tiene espacios", () => {
    const req = peticion("http://localhost:3000/api/login", {
      "x-forwarded-host": "   ",
      host: "job-radar.home.internal",
      "x-forwarded-proto": "https",
    });

    expect(urlDeRedireccion(req, "/ofertas").toString()).toBe(
      "https://job-radar.home.internal/ofertas",
    );
  });

  it("usa el protocolo de request.url cuando falta x-forwarded-proto", () => {
    const reqHttp = peticion("http://localhost:3000/api/login", {
      host: "job-radar.home.internal",
    });
    expect(urlDeRedireccion(reqHttp, "/ofertas").toString()).toBe(
      "http://job-radar.home.internal/ofertas",
    );

    const reqHttps = peticion("https://localhost:3000/api/login", {
      "x-forwarded-host": "job-radar.home.internal",
    });
    expect(urlDeRedireccion(reqHttps, "/ofertas").toString()).toBe(
      "https://job-radar.home.internal/ofertas",
    );
  });

  it("mantiene el origen de request.url cuando no hay cabeceras de proxy", () => {
    const req = peticion("http://localhost:3000/api/login");

    expect(urlDeRedireccion(req, "/ofertas").toString()).toBe("http://localhost:3000/ofertas");
    expect(urlDeRedireccion(req, "/login?error=1").toString()).toBe(
      "http://localhost:3000/login?error=1",
    );
  });

  it.each([
    "host invalido",
    "evil.com/ruta",
    "https://evil.com",
    "user@evil.com",
    "evil.com?x=1",
    "evil.com#x",
    "evil.com\\x",
    "evil.com:0",
    "evil.com:99999",
    "evil.com:abc",
    "evil.com:",
    "-malo.com",
    "malo-.com",
    "a..b",
    "123456",
    "999.999.999.999",
    ", job-radar.home.internal",
    "[::1",
  ])("cae al origen de request.url cuando x-forwarded-host es invalido (%s)", (hostInvalido) => {
    const req = peticion("http://localhost:3000/api/login", {
      "x-forwarded-host": hostInvalido,
      host: "job-radar.home.internal",
      "x-forwarded-proto": "https",
    });

    expect(urlDeRedireccion(req, "/ofertas").toString()).toBe("http://localhost:3000/ofertas");
  });

  it.each(["a.com, b.com", "evil.com/ruta"])(
    "cae al origen de request.url cuando host es invalido (%s)",
    (hostInvalido) => {
      const req = peticion("http://localhost:3000/api/login", {
        host: hostInvalido,
        "x-forwarded-proto": "https",
      });

      expect(urlDeRedireccion(req, "/ofertas").toString()).toBe("http://localhost:3000/ofertas");
    },
  );

  it("acepta direcciones IPv4 e IPv6 con corchetes validas", () => {
    const reqIpv4 = peticion("http://localhost:3000/api/login", {
      "x-forwarded-host": "192.168.1.10:3060",
      "x-forwarded-proto": "http",
    });
    expect(urlDeRedireccion(reqIpv4, "/ofertas").toString()).toBe(
      "http://192.168.1.10:3060/ofertas",
    );

    const reqIpv6 = peticion("http://localhost:3000/api/login", {
      "x-forwarded-host": "[::1]:3000",
      "x-forwarded-proto": "http",
    });
    expect(urlDeRedireccion(reqIpv6, "/ofertas").toString()).toBe("http://[::1]:3000/ofertas");
  });

  it.each(["javascript", "ftp", "data", "https://evil.com"])(
    "ignora x-forwarded-proto no valido (%s) y usa el protocolo de request.url",
    (protoInvalido) => {
      const req = peticion("http://localhost:3000/api/login", {
        "x-forwarded-host": "job-radar.home.internal",
        "x-forwarded-proto": protoInvalido,
      });

      expect(urlDeRedireccion(req, "/ofertas").toString()).toBe(
        "http://job-radar.home.internal/ofertas",
      );
    },
  );

  it.each(["//evil.com", "/\\evil.com", "https://evil.com", "ofertas"])(
    "rechaza rutas no relativas o protocol-relative (%s)",
    (rutaInvalida) => {
      const req = peticion("http://localhost:3000/api/login", {
        "x-forwarded-host": "job-radar.home.internal",
        "x-forwarded-proto": "https",
      });

      expect(() => urlDeRedireccion(req, rutaInvalida)).toThrow();
    },
  );
});
