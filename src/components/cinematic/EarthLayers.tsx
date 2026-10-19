"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { TEXTURE_PATHS } from "./textures";

/**
 * Earth surface + cloud layer. Uses the same synchronous useLoader / useMemo
 * pattern as the original Globe to avoid the Strict Mode texture race that
 * burned us before.
 *
 * If the realistic NASA textures are not present in /public/textures/ we
 * fall back to the existing /earth-water.png base map and skip the layers
 * that need the missing assets.
 */

/**
 * Direction of the sun in view space: fixed relative to the camera, so the
 * hemisphere facing the viewer is always lit and every marker stays readable
 * however the globe is turned. Mostly from the right and a little above and
 * behind the viewer, which puts the terminator on the left limb.
 */
const SUN_DIR = new THREE.Vector3(1.0, 0.4, 0.35).normalize();

function useOptionalTexture(
  url: string | null,
  colorSpace: THREE.ColorSpace = THREE.SRGBColorSpace,
): THREE.Texture | null {
  // We use a manual loader so a 404 doesn't throw and break the whole scene.
  const [tex, setTex] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    if (!url) return;
    const loader = new THREE.TextureLoader();
    let cancelled = false;
    loader.load(
      url,
      (t) => {
        if (cancelled) return;
        t.colorSpace = colorSpace;
        t.anisotropy = 16;
        setTex(t);
      },
      undefined,
      () => {
        // Missing texture is fine — caller handles the null branch.
      },
    );
    return () => {
      cancelled = true;
    };
  }, [url, colorSpace]);
  return tex;
}

interface EarthLayersProps {
  /** Reference assigned to the rotating group (surface + clouds + hotspots). */
  groupRef: React.MutableRefObject<THREE.Group | null>;
  /** Children rendered inside the rotating group (hotspots). */
  children?: React.ReactNode;
  /** Day map only — skips night/normal/specular/clouds to spare mobile GPUs. */
  lite?: boolean;
}

export default function EarthLayers({ groupRef, children, lite = false }: EarthLayersProps) {
  const dayMap = useOptionalTexture(TEXTURE_PATHS.day);
  const dayHdMap = useOptionalTexture(lite ? null : TEXTURE_PATHS.dayHd);
  // The water mask is data, not colour: keep it linear.
  const specularMap = useOptionalTexture(
    lite ? null : TEXTURE_PATHS.specular,
    THREE.NoColorSpace,
  );
  const cloudsMap = useOptionalTexture(lite ? null : TEXTURE_PATHS.clouds);
  const nightMap = useOptionalTexture(lite ? null : TEXTURE_PATHS.night);

  const cloudsRef = useRef<THREE.Mesh>(null);

  // Custom shader for the day/night blend when realistic textures are present.
  const surfaceMaterial = useMemo(() => {
    if (!dayMap) return null;
    return new THREE.ShaderMaterial({
      transparent: true,
      uniforms: {
        uDay: { value: dayMap },
        uNight: { value: nightMap },
        uSpecular: { value: specularMap },
        uHasNight: { value: nightMap ? 1.0 : 0.0 },
        uHasSpecular: { value: specularMap ? 1.0 : 0.0 },
        uSunDir: { value: SUN_DIR.clone() },
        // Fade-in so the surface materializes over the dark silhouette
        // instead of popping when the day texture finishes downloading.
        uFade: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          vUv = uv;
          vNormal = normalize(normalMatrix * normal);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vView = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uDay;
        uniform sampler2D uNight;
        uniform sampler2D uSpecular;
        uniform float uHasNight;
        uniform float uHasSpecular;
        uniform vec3 uSunDir;
        uniform float uFade;
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vView;

        void main() {
          vec3 n = normalize(vNormal);
          vec3 v = normalize(vView);
          vec3 sun = normalize(uSunDir);
          float cosTheta = dot(n, sun);
          // Soft terminator: a wide band so dusk reads as dusk, not a hard line.
          float lit = smoothstep(-0.12, 0.3, cosTheta);
          // Sun shading across the day side, with a floor so coastlines stay
          // legible right up to the terminator.
          // A sphere reads as a sphere through its shading curve: the ground
          // falls off toward the limb and the terminator, not just at them.
          float shade = 0.18 + 0.82 * pow(max(cosTheta, 0.0), 0.75);

          vec3 day = texture2D(uDay, vUv).rgb;
          // Blue Marble is saturated; pull it slightly toward the muted tones
          // of a real photograph before shading.
          day = mix(day, vec3(dot(day, vec3(0.299, 0.587, 0.114))), 0.12) * shade;
          vec3 night = uHasNight > 0.5 ? texture2D(uNight, vUv).rgb : vec3(0.0);
          // City lights: warm, and only where it is actually dark.
          vec3 col = mix(night * vec3(1.6, 1.3, 0.9), day, lit);

          // Sun glint on water: tight, warm, and strongest at grazing angles.
          if (uHasSpecular > 0.5) {
            float specMask = texture2D(uSpecular, vUv).r;
            vec3 h = normalize(sun + v);
            float spec = pow(max(dot(n, h), 0.0), 180.0);
            col += specMask * spec * lit * vec3(1.0, 0.95, 0.85) * 0.5;
          }

          // Thin daylight rim where the atmosphere is seen edge-on.
          float fresnel = pow(1.0 - max(dot(n, v), 0.0), 3.5);
          col += vec3(0.32, 0.55, 1.0) * fresnel * lit * 0.55;

          gl_FragColor = vec4(col, uFade);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
  }, [dayMap, nightMap, specularMap]);

  // The air seen edge-on: a shell just outside the surface, drawn from the
  // inside so only its rim shows, brightest on the sunlit limb and fading
  // through the terminator. This is most of what makes the globe look round.
  const atmosphereMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uSunDir: { value: SUN_DIR.clone() },
          uFade: { value: 0 },
        },
        vertexShader: /* glsl */ `
          varying vec3 vNormal;
          varying vec3 vView;
          void main() {
            vNormal = normalize(normalMatrix * normal);
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vView = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uSunDir;
          uniform float uFade;
          varying vec3 vNormal;
          varying vec3 vView;
          void main() {
            vec3 n = normalize(vNormal);
            vec3 v = normalize(vView);
            // Seen from inside, the shell's far wall is hit at a grazing
            // angle just outside the globe's edge and squarely further out,
            // so the glow is strongest against the limb and fades outward.
            float grazing = 1.0 - abs(dot(n, v));
            float rim = pow(grazing, 4.0);
            float lit = smoothstep(-0.35, 0.25, dot(n, normalize(uSunDir)));
            vec3 col = mix(vec3(0.18, 0.4, 0.95), vec3(0.45, 0.68, 1.0), rim);
            // Colour and alpha scale together, so where there is no glow the
            // transparent canvas stays transparent over the page backdrop.
            float strength = rim * lit * uFade;
            gl_FragColor = vec4(col * 1.15, 1.0) * strength;
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      }),
    [],
  );

  // Swap in the large day map once it arrives. Changing a uniform's value
  // does not rebuild the shader, so this is free.
  useEffect(() => {
    if (surfaceMaterial && dayHdMap) {
      surfaceMaterial.uniforms.uDay.value = dayHdMap;
    }
  }, [surfaceMaterial, dayHdMap]);

  useFrame((_state, delta) => {
    // Ease the surface and clouds in once their textures have resolved.
    if (surfaceMaterial) {
      const u = surfaceMaterial.uniforms.uFade;
      u.value = Math.min(1, u.value + delta * 1.2);
      atmosphereMaterial.uniforms.uFade.value = u.value;
    }
    if (cloudsRef.current) {
      // Clouds drift slightly faster than the surface
      cloudsRef.current.rotation.y += delta * 0.063;
      const m = cloudsRef.current.material as THREE.MeshBasicMaterial;
      m.opacity = Math.min(0.55, m.opacity + delta * 0.35);
    }
  });

  return (
    <>
      <group ref={groupRef}>
        {/* Dark ocean base sphere — keeps a believable silhouette before the
            surface shader has resolved or when only the fallback map is up. */}
        {/* Kept well inside the surface: a coarse sphere this close to a finer
            one pokes through it at the vertices and shows as dark specks. */}
        <mesh>
          <sphereGeometry args={[1.97, 40, 40]} />
          <meshBasicMaterial color="#071326" />
        </mesh>

        {/* NASA surface fades in over the dark base once its texture lands —
            no flat-color fallback layer, so there's no blue flash on load. */}
        {surfaceMaterial && (
          <mesh>
            {/* Fine enough that the limb stays a smooth curve from the horizon pose. */}
            <sphereGeometry args={[2, 96, 96]} />
            <primitive object={surfaceMaterial} attach="material" />
          </mesh>
        )}

        {children}
      </group>

      {/* Atmosphere shell, outside the clouds. Skipped on the lite path. */}
      {!lite && surfaceMaterial && (
        <mesh renderOrder={2}>
          <sphereGeometry args={[2.11, 96, 96]} />
          <primitive object={atmosphereMaterial} attach="material" />
        </mesh>
      )}

      {/* Cloud layer — rotates faster and outside the rotating group so
          its motion is independent of the hotspot rotation. */}
      {cloudsMap && (
        <mesh ref={cloudsRef}>
          <sphereGeometry args={[2.012, 96, 96]} />
          <meshBasicMaterial
            map={cloudsMap}
            transparent
            opacity={0}
            depthWrite={false}
            blending={THREE.NormalBlending}
          />
        </mesh>
      )}
    </>
  );
}
