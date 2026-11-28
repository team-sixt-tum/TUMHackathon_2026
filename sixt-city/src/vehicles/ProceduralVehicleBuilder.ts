import * as THREE from 'three';
import { VehicleConfig } from '../types/game';
import { createGtaSixtLicensePlate } from './LicensePlateBuilder';

export interface BuiltVehicleVisuals {
  root: THREE.Group;
  chassisMesh: THREE.Group;
  wheelNodes: [THREE.Object3D, THREE.Object3D, THREE.Object3D, THREE.Object3D];
  brakeLightMat: THREE.MeshStandardMaterial;
  reverseLightMat: THREE.MeshStandardMaterial;
  steeringWheelNode?: THREE.Object3D;
  /** Hinged front-left (driver) door pivot in chassis space; negative rotation.y swings the door open outward (+X) */
  driverDoorPivot?: THREE.Object3D;
  /** Hinged front-right (passenger) door pivot; mirrored, so positive rotation.y swings it open outward (-X) */
  passengerDoorPivot?: THREE.Object3D;
  isExternalModel: boolean;
  /** Cabin parts (seats, dashboard, steering wheel …): only rendered close up or when driving */
  interiorParts?: THREE.Object3D[];
  /** Outer meshes with simplified index buffers in userData.lodIndex = [full, mid, far] */
  lodMeshes?: THREE.Mesh[];
  /** Invisible one-draw-call shadow caster (layer 1: seen only by the sun's shadow camera) */
  shadowProxy?: THREE.Mesh;
}

/**
 * Builds sleek, multi-part stylized semi-realistic procedural vehicles
 * tailored to each vehicle category (Roadster, Coupe, Luxury SUV, Sleek SUV, Compact).
 * Vehicle forward direction is +Z, up is +Y.
 */
export function buildProceduralVehicle(config: VehicleConfig): BuiltVehicleVisuals {
  const root = new THREE.Group();
  root.name = `Vehicle_${config.id}`;

  const chassisMesh = new THREE.Group();
  root.add(chassisMesh);

  const [w, _h, l] = config.chassisDimensions;
  const style = config.bodyStyle;

  // Physically based automotive clearcoat paint
  const paintMat = new THREE.MeshPhysicalMaterial({
    color: config.primaryColor,
    metalness: 0.45,
    roughness: 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.07,
    envMapIntensity: 1.35,
  });

  const accentMat = new THREE.MeshStandardMaterial({
    color: config.accentColor,
    roughness: 0.38,
    metalness: 0.65,
  });

  const carbonTrimMat = new THREE.MeshStandardMaterial({
    color: '#181a20',
    roughness: 0.52,
    metalness: 0.35,
  });

  const chromeMat = new THREE.MeshStandardMaterial({
    color: '#e5e9f0',
    roughness: 0.14,
    metalness: 0.94,
  });

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: '#101b28',
    roughness: 0.06,
    metalness: 0.15,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    transparent: true,
    opacity: 0.84,
  });

  const interiorMat = new THREE.MeshStandardMaterial({
    color: config.interiorColor,
    roughness: 0.78,
    metalness: 0.05,
  });

  const headlightMat = new THREE.MeshStandardMaterial({
    color: '#fff8ea',
    emissive: '#fff1d0',
    emissiveIntensity: 1.9,
    roughness: 0.15,
  });

  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: '#9e1111',
    emissive: '#ff1f1f',
    emissiveIntensity: 0.65,
    roughness: 0.2,
  });

  const reverseLightMat = new THREE.MeshStandardMaterial({
    color: '#dce2ec',
    emissive: '#ffffff',
    emissiveIntensity: 0.08,
    roughness: 0.25,
  });

  // Shared underbody / splitter
  const lowerBodyY = style === 'boxySuv' ? 0.08 : style === 'sleekSuv' ? 0.06 : 0.02;
  const bodyH = style === 'boxySuv' ? 0.62 : style === 'sleekSuv' ? 0.56 : 0.48;

  const underTray = new THREE.Mesh(new THREE.BoxGeometry(w * 0.94, 0.16, l * 0.94), carbonTrimMat);
  underTray.position.set(0, lowerBodyY - bodyH * 0.45, 0);
  underTray.castShadow = true;
  chassisMesh.add(underTray);

  // Main sculpted lower fuselage
  const mainBody = new THREE.Mesh(new THREE.BoxGeometry(w, bodyH, l * 0.96), paintMat);
  mainBody.position.set(0, lowerBodyY, 0);
  mainBody.castShadow = true;
  mainBody.receiveShadow = true;
  chassisMesh.add(mainBody);

  // Sculpted front hood & nose taper
  const noseLen = style === 'boxySuv' ? l * 0.24 : l * 0.30;
  const noseH = style === 'boxySuv' ? bodyH * 0.92 : bodyH * 0.68;
  const nose = new THREE.Mesh(new THREE.BoxGeometry(w * 0.96, noseH, noseLen), paintMat);
  nose.position.set(0, lowerBodyY + (style === 'boxySuv' ? 0.05 : -0.02), l * 0.36);
  nose.rotation.x = style === 'boxySuv' ? 0.02 : 0.09;
  nose.castShadow = true;
  chassisMesh.add(nose);

  // Front grille & intake
  const grilleW = style === 'boxySuv' ? w * 0.72 : w * 0.56;
  const grilleH = style === 'boxySuv' ? 0.32 : 0.22;
  const grille = new THREE.Mesh(new THREE.BoxGeometry(grilleW, grilleH, 0.08), carbonTrimMat);
  grille.position.set(0, lowerBodyY - 0.02, l * 0.495);
  chassisMesh.add(grille);

  // Grille chrome / accent bar
  const grilleBar = new THREE.Mesh(new THREE.BoxGeometry(grilleW * 0.88, 0.04, 0.1), chromeMat);
  grilleBar.position.set(0, lowerBodyY + 0.02, l * 0.50);
  chassisMesh.add(grilleBar);

  // Front & rear bumpers
  const frontLip = new THREE.Mesh(new THREE.BoxGeometry(w * 0.99, 0.14, 0.26), accentMat);
  frontLip.position.set(0, lowerBodyY - bodyH * 0.38, l * 0.46);
  chassisMesh.add(frontLip);

  const rearDiffuser = new THREE.Mesh(new THREE.BoxGeometry(w * 0.96, 0.18, 0.26), carbonTrimMat);
  rearDiffuser.position.set(0, lowerBodyY - bodyH * 0.36, -l * 0.45);
  chassisMesh.add(rearDiffuser);

  // Twin chrome exhaust tips
  for (const ex of [-w * 0.28, w * 0.28]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.2, 10), chromeMat);
    pipe.rotation.x = Math.PI * 0.5;
    pipe.position.set(ex, lowerBodyY - bodyH * 0.38, -l * 0.50);
    chassisMesh.add(pipe);
  }

  // GTA  SIXT license plates (front & rear)
  const plateFront = createGtaSixtLicensePlate();
  plateFront.name = 'FrontLicensePlate_GTA_SIXT';
  plateFront.position.set(0, lowerBodyY - 0.1, l * 0.51);
  chassisMesh.add(plateFront);

  const plateRear = createGtaSixtLicensePlate();
  plateRear.name = 'RearLicensePlate_GTA_SIXT';
  plateRear.position.set(0, lowerBodyY - 0.06, -l * 0.498);
  plateRear.rotation.y = Math.PI;
  chassisMesh.add(plateRear);

  // LED Headlights & Taillights
  const hlY = lowerBodyY + bodyH * 0.14;
  for (const sx of [-1, 1]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(w * 0.22, 0.12, 0.12), headlightMat);
    hl.position.set(sx * w * 0.34, hlY, l * 0.475);
    chassisMesh.add(hl);

    const tl = new THREE.Mesh(new THREE.BoxGeometry(w * 0.24, 0.11, 0.09), brakeLightMat);
    tl.position.set(sx * w * 0.33, hlY + 0.03, -l * 0.48);
    chassisMesh.add(tl);

    const rev = new THREE.Mesh(new THREE.BoxGeometry(w * 0.09, 0.07, 0.09), reverseLightMat);
    rev.position.set(sx * w * 0.18, hlY + 0.03, -l * 0.482);
    chassisMesh.add(rev);
  }

  // Full-width light bar for Porsche roadster & sleek SUV
  if (style === 'roadster' || style === 'sleekSuv') {
    const lightBar = new THREE.Mesh(new THREE.BoxGeometry(w * 0.86, 0.055, 0.08), brakeLightMat);
    lightBar.position.set(0, hlY + 0.04, -l * 0.484);
    chassisMesh.add(lightBar);
  }

  // Hinged front-left (driver) door panel + handle + mirror so procedural vehicles open their door too
  const doorLen = Math.min(1.22, l * 0.27);
  const doorH = bodyH * 0.96;
  const doorHingeZ = l * 0.19;
  const driverDoorPivot = new THREE.Group();
  driverDoorPivot.name = 'DriverDoorPivot';
  driverDoorPivot.position.set(w * 0.5 - 0.02, lowerBodyY, doorHingeZ);

  const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(0.06, doorH, doorLen), paintMat);
  doorPanel.position.set(0.015, 0, -doorLen * 0.5);
  doorPanel.castShadow = true;
  driverDoorPivot.add(doorPanel);

  const doorHandle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.045, 0.16), chromeMat);
  doorHandle.position.set(0.055, doorH * 0.22, -doorLen * 0.78);
  driverDoorPivot.add(doorHandle);

  const leftMirror = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.11, 0.15), accentMat);
  leftMirror.position.set(0.09, bodyH * 0.48, l * 0.14 - doorHingeZ);
  driverDoorPivot.add(leftMirror);

  driverDoorPivot.userData.doorBounds = {
    minX: w * 0.5 - 0.05,
    maxX: w * 0.5 + 0.05,
    minY: lowerBodyY - doorH * 0.5,
    maxY: lowerBodyY + doorH * 0.5,
    minZ: doorHingeZ - doorLen,
    maxZ: doorHingeZ,
    hingeX: w * 0.5 - 0.02,
    hingeY: lowerBodyY,
    hingeZ: doorHingeZ,
  };
  chassisMesh.add(driverDoorPivot);

  // Mirrored front-right (passenger) door: opens when the player has to get in from the passenger side
  const passengerDoorPivot = new THREE.Group();
  passengerDoorPivot.name = 'PassengerDoorPivot';
  passengerDoorPivot.position.set(-(w * 0.5 - 0.02), lowerBodyY, doorHingeZ);
  const rightDoorPanel = new THREE.Mesh(new THREE.BoxGeometry(0.06, doorH, doorLen), paintMat);
  rightDoorPanel.position.set(-0.015, 0, -doorLen * 0.5);
  rightDoorPanel.castShadow = true;
  passengerDoorPivot.add(rightDoorPanel);
  const rightDoorHandle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.045, 0.16), chromeMat);
  rightDoorHandle.position.set(-0.055, doorH * 0.22, -doorLen * 0.78);
  passengerDoorPivot.add(rightDoorHandle);
  const rightMirror = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.11, 0.15), accentMat);
  rightMirror.position.set(-0.09, bodyH * 0.48, l * 0.14 - doorHingeZ);
  passengerDoorPivot.add(rightMirror);
  passengerDoorPivot.userData.doorBounds = {
    minX: -(w * 0.5 + 0.05),
    maxX: -(w * 0.5 - 0.05),
    minY: lowerBodyY - doorH * 0.5,
    maxY: lowerBodyY + doorH * 0.5,
    minZ: doorHingeZ - doorLen,
    maxZ: doorHingeZ,
    hingeX: -(w * 0.5 - 0.02),
    hingeY: lowerBodyY,
    hingeZ: doorHingeZ,
  };
  chassisMesh.add(passengerDoorPivot);

  // Wheel arch flares (subtle sport stance or rugged SUV arches)
  const flareThickness = style === 'boxySuv' ? 0.12 : 0.06;
  for (const wp of config.wheelPositions) {
    const arch = new THREE.Mesh(
      new THREE.BoxGeometry(flareThickness, 0.24, config.physics.wheelRadius * 2.15),
      style === 'boxySuv' ? carbonTrimMat : paintMat
    );
    arch.position.set(
      wp[0] > 0 ? w * 0.5 + flareThickness * 0.2 : -w * 0.5 - flareThickness * 0.2,
      lowerBodyY - 0.05,
      wp[2]
    );
    chassisMesh.add(arch);
  }

  // === BODY-STYLE SPECIFIC GREENHOUSE / CABIN / ROOF ===
  const cabinBaseY = lowerBodyY + bodyH * 0.5;

  if (style === 'roadster' || style === 'compact') {
    // Open-top Miami Convertible!!
    // Recessed leather cockpit tub
    const cockpit = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78, 0.24, l * 0.42), interiorMat);
    cockpit.position.set(0, cabinBaseY + 0.03, -l * 0.04);
    chassisMesh.add(cockpit);

    // Sport bucket seats
    for (const sx of [-0.36, 0.36]) {
      const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.48, 0.14), interiorMat);
      seatBack.position.set(sx, cabinBaseY + 0.22, -l * 0.11);
      seatBack.rotation.x = -0.22;
      seatBack.castShadow = true;
      chassisMesh.add(seatBack);

      const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.12), accentMat);
      headrest.position.set(sx, cabinBaseY + 0.48, -l * 0.16);
      chassisMesh.add(headrest);

      // Chrome roll hoop behind each seat
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.025, 8, 14, Math.PI), chromeMat);
      hoop.position.set(sx, cabinBaseY + 0.36, -l * 0.22);
      chassisMesh.add(hoop);
    }

    // Dashboard & steering wheel
    const dash = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78, 0.22, 0.44), carbonTrimMat);
    dash.position.set(0, cabinBaseY + 0.12, l * 0.12);
    chassisMesh.add(dash);

    const steeringWheel = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.024, 8, 16), carbonTrimMat);
    steeringWheel.position.set(-0.36, cabinBaseY + 0.26, l * 0.06);
    steeringWheel.rotation.x = 0.35;
    chassisMesh.add(steeringWheel);

    // Raked aerodynamic windshield frame & glass
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(w * 0.84, 0.46, 0.06), glassMat);
    windshield.position.set(0, cabinBaseY + 0.22, l * 0.17);
    windshield.rotation.x = -0.58;
    chassisMesh.add(windshield);

    const wsFrame = new THREE.Mesh(new THREE.BoxGeometry(w * 0.88, 0.05, 0.08), accentMat);
    wsFrame.position.set(0, cabinBaseY + 0.42, l * 0.04);
    chassisMesh.add(wsFrame);

    // Subtle sport ducktail spoiler for Porsche
    if (style === 'roadster') {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(w * 0.84, 0.06, 0.24), accentMat);
      wing.position.set(0, cabinBaseY + 0.12, -l * 0.43);
      wing.rotation.x = 0.16;
      wing.castShadow = true;
      chassisMesh.add(wing);
    }
  } else if (style === 'coupe') {
    // Sleek fastback sports coupe (BMW M4 Competition)
    const cabinH = 0.48;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(w * 0.80, cabinH, l * 0.46), glassMat);
    cabin.position.set(0, cabinBaseY + cabinH * 0.46, -l * 0.04);
    cabin.castShadow = true;
    chassisMesh.add(cabin);

    // Carbon fiber roof cap
    const roof = new THREE.Mesh(new THREE.BoxGeometry(w * 0.76, 0.07, l * 0.36), carbonTrimMat);
    roof.position.set(0, cabinBaseY + cabinH - 0.01, -l * 0.06);
    roof.castShadow = true;
    chassisMesh.add(roof);

    // Sloped front windshield & rear fastback glass
    const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78, 0.56, 0.06), glassMat);
    frontGlass.position.set(0, cabinBaseY + 0.22, l * 0.22);
    frontGlass.rotation.x = -0.72;
    chassisMesh.add(frontGlass);

    const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(w * 0.76, 0.58, 0.06), glassMat);
    rearGlass.position.set(0, cabinBaseY + 0.22, -l * 0.29);
    rearGlass.rotation.x = 0.85;
    chassisMesh.add(rearGlass);

    // Lip spoiler
    const spoiler = new THREE.Mesh(new THREE.BoxGeometry(w * 0.82, 0.07, 0.18), carbonTrimMat);
    spoiler.position.set(0, cabinBaseY + 0.06, -l * 0.46);
    chassisMesh.add(spoiler);
  } else if (style === 'boxySuv') {
    // Iconic squared-off luxury SUV (Mercedes-AMG G 63)
    const cabinH = 0.74;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(w * 0.88, cabinH, l * 0.62), paintMat);
    cabin.position.set(0, cabinBaseY + cabinH * 0.48, -l * 0.12);
    cabin.castShadow = true;
    chassisMesh.add(cabin);

    // Wrap-around upright tinted SUV windows
    const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(w * 0.90, cabinH * 0.64, l * 0.54), glassMat);
    sideGlass.position.set(0, cabinBaseY + cabinH * 0.50, -l * 0.12);
    chassisMesh.add(sideGlass);

    const frontBackGlass = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78, cabinH * 0.64, l * 0.64), glassMat);
    frontBackGlass.position.set(0, cabinBaseY + cabinH * 0.50, -l * 0.12);
    chassisMesh.add(frontBackGlass);

    // Signature rear door-mounted spare tire cover!
    const spareTire = new THREE.Mesh(new THREE.CylinderGeometry(0.39, 0.39, 0.24, 18), carbonTrimMat);
    spareTire.rotation.x = Math.PI * 0.5;
    spareTire.position.set(0, cabinBaseY + 0.08, -l * 0.52);
    spareTire.castShadow = true;
    chassisMesh.add(spareTire);

    const spareRim = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.30, 0.26, 18), chromeMat);
    spareRim.rotation.x = Math.PI * 0.5;
    spareRim.position.set(0, cabinBaseY + 0.08, -l * 0.52);
    chassisMesh.add(spareRim);

    // Chrome side running boards
    for (const sx of [-1, 1]) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.07, l * 0.48), chromeMat);
      step.position.set(sx * (w * 0.5 + 0.04), lowerBodyY - bodyH * 0.44, -0.02);
      chassisMesh.add(step);
    }
  } else {
    // Sleek floating-roof modern SUV (Range Rover Velar)
    const cabinH = 0.58;
    const greenhouse = new THREE.Mesh(new THREE.BoxGeometry(w * 0.84, cabinH, l * 0.56), glassMat);
    greenhouse.position.set(0, cabinBaseY + cabinH * 0.46, -l * 0.08);
    greenhouse.castShadow = true;
    chassisMesh.add(greenhouse);

    // Contrast black floating roof
    const roof = new THREE.Mesh(new THREE.BoxGeometry(w * 0.82, 0.09, l * 0.54), accentMat);
    roof.position.set(0, cabinBaseY + cabinH - 0.02, -l * 0.10);
    roof.castShadow = true;
    chassisMesh.add(roof);

    // Raked front windshield
    const ws = new THREE.Mesh(new THREE.BoxGeometry(w * 0.82, 0.62, 0.06), glassMat);
    ws.position.set(0, cabinBaseY + 0.26, l * 0.22);
    ws.rotation.x = -0.62;
    chassisMesh.add(ws);
  }

  // === 4 ARTICULATED WHEEL ASSEMBLIES (FL, FR, RL, RR) ===
  const tireMat = new THREE.MeshStandardMaterial({
    color: '#17181d',
    roughness: 0.86,
    metalness: 0.05,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: style === 'boxySuv' ? '#252830' : '#d5dbe5',
    roughness: 0.22,
    metalness: 0.88,
  });
  const caliperMat = new THREE.MeshStandardMaterial({
    color: style === 'roadster' || style === 'coupe' ? '#ff5f00' : '#c92a2a',
    roughness: 0.35,
    metalness: 0.4,
  });

  const radius = config.physics.wheelRadius;
  const wheelWidth = config.physics.wheelWidth;
  const tireGeo = new THREE.CylinderGeometry(radius, radius, wheelWidth, 20);
  tireGeo.rotateZ(Math.PI * 0.5);

  const rimGeo = new THREE.CylinderGeometry(radius * 0.66, radius * 0.66, wheelWidth + 0.02, 16);
  rimGeo.rotateZ(Math.PI * 0.5);

  const spokeGeo = new THREE.BoxGeometry(wheelWidth + 0.035, radius * 1.12, 0.045);

  const wheelNodes: THREE.Object3D[] = [];
  for (let i = 0; i < 4; i++) {
    const steerPivot = new THREE.Group();
    const spinPivot = new THREE.Group();
    spinPivot.name = `WheelSpin_${i}`;

    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.castShadow = true;
    spinPivot.add(tire);

    const rim = new THREE.Mesh(rimGeo, rimMat);
    spinPivot.add(rim);

    // 5-spoke star alloy wheel pattern (makes wheel rotation clearly visible!)
    for (let s = 0; s < 5; s++) {
      const spoke = new THREE.Mesh(spokeGeo, rimMat);
      spoke.rotation.x = (s / 5) * Math.PI;
      spinPivot.add(spoke);
    }

    // Brake caliper accent
    const caliper = new THREE.Mesh(new THREE.BoxGeometry(wheelWidth * 0.72, radius * 0.36, radius * 0.24), caliperMat);
    caliper.position.set(0, 0, radius * 0.28);
    steerPivot.add(caliper);

    steerPivot.add(spinPivot);
    const wp = config.wheelPositions[i];
    steerPivot.position.set(wp[0], wp[1] - config.physics.suspensionRestLength * 0.5, wp[2]);
    root.add(steerPivot);
    wheelNodes.push(steerPivot);
  }

  return {
    root,
    chassisMesh,
    wheelNodes: wheelNodes as [THREE.Object3D, THREE.Object3D, THREE.Object3D, THREE.Object3D],
    brakeLightMat,
    reverseLightMat,
    driverDoorPivot,
    passengerDoorPivot,
    isExternalModel: false,
  };
}
