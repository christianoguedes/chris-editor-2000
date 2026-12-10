/**
 * The Remotion packages the editor downloads when the user installs Remotion
 * (Configurações › Animações Remotion). Generated from an npm lockfile: exact
 * versions, tarballs and sha512. Remotion never ships inside the app (license:
 * the user accepts it at install time). TypeScript and React's types come along
 * for the code editor (type checking and completions). Bump together with the tests.
 */
export const REMOTION_VERSION = "4.0.549";

export interface KitPackage {
  /** Folder under node_modules (nested folders keep npm's layout). */
  path: string;
  version: string;
  tarball: string;
  integrity: string;
}

export const REMOTION_KIT: KitPackage[] = [
  {
    path: "@mediabunny/aac-encoder",
    version: "1.66.0",
    tarball: "https://registry.npmjs.org/@mediabunny/aac-encoder/-/aac-encoder-1.66.0.tgz",
    integrity: "sha512-46RM06RQGIqC+HQI30e2HR2JTgk6dzyD/ybD23E6zuc7R22/x1XIQHghJDkfKnHF72ztJBZxNbt/NncH7SrvYQ=="
  },
  {
    path: "@mediabunny/flac-encoder",
    version: "1.66.0",
    tarball: "https://registry.npmjs.org/@mediabunny/flac-encoder/-/flac-encoder-1.66.0.tgz",
    integrity: "sha512-LbGOF9zz1u4uAsqV9v3RTbTKmfcGHVNKofqCPuJRrCU2PZcQtVd+M0GyZs5bPptauxcGUvWUaZIbUB0mMAa+Mw=="
  },
  {
    path: "@mediabunny/mp3-encoder",
    version: "1.66.0",
    tarball: "https://registry.npmjs.org/@mediabunny/mp3-encoder/-/mp3-encoder-1.66.0.tgz",
    integrity: "sha512-Co1ChvNYWdjCAVCbbWRVu1PdpY8A7M85wVypc2rpKV3IFWzc/Y2C211BeAgMrk6rTi9DvluI0KuwxIEfAtFSlg=="
  },
  {
    path: "@remotion/google-fonts",
    version: "4.0.549",
    tarball: "https://registry.npmjs.org/@remotion/google-fonts/-/google-fonts-4.0.549.tgz",
    integrity: "sha512-TnfO4ohnkS7C/LJb19HZCSoKmjDRM4qAKj3AkHNOwGDlHEsEYaRmqckDVxlh0Ek/wzW//lrbEzwKdZ53IX9URA=="
  },
  {
    path: "@remotion/layout-utils",
    version: "4.0.549",
    tarball: "https://registry.npmjs.org/@remotion/layout-utils/-/layout-utils-4.0.549.tgz",
    integrity: "sha512-NiNAwqunc6drcx5o8Z7FGivtAceqoahKTmZqnMnedqtqtDec7CVpeYtvvK7pQnlnU0sO60jI7GLHO69gjdm+yg=="
  },
  {
    path: "@remotion/licensing",
    version: "4.0.549",
    tarball: "https://registry.npmjs.org/@remotion/licensing/-/licensing-4.0.549.tgz",
    integrity: "sha512-itbwv/7M9rqp5R17cLSihrx4rVZJ7NXKaALzNMLd0PcL7qJQ2xLRgu+5QqoUYEW2hLZ3UA7UnE5JYCvK4V31mg=="
  },
  {
    path: "@remotion/motion-blur",
    version: "4.0.549",
    tarball: "https://registry.npmjs.org/@remotion/motion-blur/-/motion-blur-4.0.549.tgz",
    integrity: "sha512-jzr4hONawcTHPLlO7BpYjLqWHEkDHtAGaU+MZsXXVCaA/9DHwIU0i3pZjPgyRtQ9uRq9ZwVTKg2YsWYnL29qhw=="
  },
  {
    path: "@remotion/noise",
    version: "4.0.549",
    tarball: "https://registry.npmjs.org/@remotion/noise/-/noise-4.0.549.tgz",
    integrity: "sha512-7KeXyh23Fv/4TZkMwjHjAohsObrran8t5COYumqi3gOCuznVV5zxnshbERHpFQvopI3OkSPoEkDRODiLI0eBhg=="
  },
  {
    path: "@remotion/paths",
    version: "4.0.549",
    tarball: "https://registry.npmjs.org/@remotion/paths/-/paths-4.0.549.tgz",
    integrity: "sha512-pEy4k7gAw9WDFUCqMczk/P+OWS2a8j15av02YKFhZlcv2KKJJZnO7OcGZe6ZrdDnhsk0yl1hM9q9SC36QDkdZQ=="
  },
  {
    path: "@remotion/player",
    version: "4.0.549",
    tarball: "https://registry.npmjs.org/@remotion/player/-/player-4.0.549.tgz",
    integrity: "sha512-sRaEoIcSsZdgJJroFgzN35ZzhZOXiSU8ubLpIHYci8g8sNOF00DSWqS88RBc1yop+WbRUqXRt+mPrvmMMISTNA=="
  },
  {
    path: "@remotion/shapes",
    version: "4.0.549",
    tarball: "https://registry.npmjs.org/@remotion/shapes/-/shapes-4.0.549.tgz",
    integrity: "sha512-19v25NpYqTjI6G4IqBbZ+MolJL2MN2dPLcpH7guO/MoSZOuYf4wowmDnfQhdYULzJeg4a//gDI2sO+tI+gJDDQ=="
  },
  {
    path: "@remotion/transitions",
    version: "4.0.549",
    tarball: "https://registry.npmjs.org/@remotion/transitions/-/transitions-4.0.549.tgz",
    integrity: "sha512-WVQ5CUsvxPeVLS66bI3sJmrAoe5AYgQXtvZQv4Jql8pXWBFd05hORQWMhE+XljSMzHO5wamEM06I4OL2mRoBuA=="
  },
  {
    path: "@remotion/web-renderer",
    version: "4.0.549",
    tarball: "https://registry.npmjs.org/@remotion/web-renderer/-/web-renderer-4.0.549.tgz",
    integrity: "sha512-nL7AaqGj1k0PPx8T/+n9lTEZvZ5JEG/qjlSEkd2DGz1jiC0P0lvkgm6ulrr7SSDt38JHbOlF3UWCU0nwfNP/8g=="
  },
  {
    path: "@remotion/zod-types",
    version: "4.0.549",
    tarball: "https://registry.npmjs.org/@remotion/zod-types/-/zod-types-4.0.549.tgz",
    integrity: "sha512-nRZQk0VJAjPHUMxoSB0nXjo5Wqj/ybZO343RJ++DeHOMOOQ4UHBpIM9c8oP8LwrfL4j63bA1TxxnXdkNTz35qw=="
  },
  {
    path: "@types/dom-mediacapture-transform",
    version: "0.1.12",
    tarball: "https://registry.npmjs.org/@types/dom-mediacapture-transform/-/dom-mediacapture-transform-0.1.12.tgz",
    integrity: "sha512-d7/QsLRwF864A5mgIM/YrfiglHoYn7zgCcAoJgW404r+2DwnNr7EBbLnCWpmOMgH8y0te73L1AV6H1bmauaWFw=="
  },
  {
    path: "@types/dom-webcodecs",
    version: "0.1.13",
    tarball: "https://registry.npmjs.org/@types/dom-webcodecs/-/dom-webcodecs-0.1.13.tgz",
    integrity: "sha512-O5hkiFIcjjszPIYyUSyvScyvrBoV3NOEEZx/pMlsu44TKzWNkLVBBxnxJz42in5n3QIolYOcBYFCPZZ0h8SkwQ=="
  },
  {
    path: "@types/react",
    version: "19.3.3",
    tarball: "https://registry.npmjs.org/@types/react/-/react-19.3.3.tgz",
    integrity: "sha512-K8uWpJc4teiuOPdiP1umjeA9rGMgVPiXuoL66fcS1QlwBT1WMqY8PORmub9FadopIs+RCW6siYEs7Lpq+vDlog=="
  },
  {
    path: "csstype",
    version: "3.2.4",
    tarball: "https://registry.npmjs.org/csstype/-/csstype-3.2.4.tgz",
    integrity: "sha512-PoKaoPzQapnEoqUSnHx1u6W6ku8CVEgKsnpmmzU3m1nwkidpPBQ8V/Zq2+bWNrsOKoKLwTGdbx6xF7BXP1zLVQ=="
  },
  {
    path: "mediabunny",
    version: "1.66.0",
    tarball: "https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.0.tgz",
    integrity: "sha512-0Zff/qLkY1ZRyjBEt2vQjLeMigmU/dFKwJLpiPyCiskIel2f2R2kqMxaLYbeHN+rmyz4PVwwLSnU9anjUHHeJQ=="
  },
  {
    path: "react",
    version: "19.3.1",
    tarball: "https://registry.npmjs.org/react/-/react-19.3.1.tgz",
    integrity: "sha512-QNhWdt7nrgVWWQG58QuGsAR3jv3Hbe4mb4vz7w2csnHavciZJgda1CPNaldF6eVxv90ud3jUXpKlHL69gO38yw=="
  },
  {
    path: "react-dom",
    version: "19.3.1",
    tarball: "https://registry.npmjs.org/react-dom/-/react-dom-19.3.1.tgz",
    integrity: "sha512-Y0bARz53lhEC1NMCASs0/j+faB/zqt3R8hpvg1e8+61ZVJ4UL0UdC4cBbXfZMcIuhrfgeILTLe+ZeBCavQPtKQ=="
  },
  {
    path: "remotion",
    version: "4.0.549",
    tarball: "https://registry.npmjs.org/remotion/-/remotion-4.0.549.tgz",
    integrity: "sha512-uKthINQvERrjnrAnVAMFYWK4EjiFkq1MdQGBUWr6bG9L3L2AyszeFQ1lKenQ7hKnUkLK+ik2h6Xkt9LuvApAWw=="
  },
  {
    path: "scheduler",
    version: "0.28.0",
    tarball: "https://registry.npmjs.org/scheduler/-/scheduler-0.28.0.tgz",
    integrity: "sha512-juorfCmIkIw8tT+p5BXSm6PJjQF/ycEYmKyzURCIt/RaZIhL+PulbQ9Yu2z1HdOJDdqDTlxA1+xKBmHXJsczAw=="
  },
  {
    path: "simplex-noise",
    version: "4.0.1",
    tarball: "https://registry.npmjs.org/simplex-noise/-/simplex-noise-4.0.1.tgz",
    integrity: "sha512-zl/+bdSqW7HJOQ0oDbxrNYaF4F5ik0i7M6YOYmEoIJNtg16NpvWaTTM1Y7oV/7T0jFljawLgYPS81Uu2rsfo1A=="
  },
  {
    path: "typescript",
    version: "5.9.3",
    tarball: "https://registry.npmjs.org/typescript/-/typescript-5.9.3.tgz",
    integrity: "sha512-jl1vZzPDinLr9eUt3J/t7V6FgNEw9QjvBPdysz9KfQDD41fQrC2Y4vKQdiaUpFT4bXlb1RHhLpp8wtm6M5TgSw=="
  },
  {
    path: "zod",
    version: "4.6.7",
    tarball: "https://registry.npmjs.org/zod/-/zod-4.6.7.tgz",
    integrity: "sha512-g8W2D2kU6a8untc053fX1uVBKzM7yqAxW/3zwk83+6RyF2+SKOuV+c0wBDhUwzV1PaGapmZH+rmcUzPf+3CGwg=="
  }
];
