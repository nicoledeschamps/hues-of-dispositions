// The preset shelf. Every recipe keeps its key, so a saved name never points at nothing.
// Recipes hold steady: no random noise, no dense lines, and faces keep detail in light and dark.
const FX_PRESET_CATEGORIES = ['all','motion','film','retro','digital','creative','glitch'];
const FX_PRESET_CAT_LABELS = {all:'All',motion:'Motion',film:'Film',retro:'Retro',digital:'Digital',creative:'Creative',glitch:'Glitch'};
const FX_PRESET_CAT_COLORS = {all:'#A899C2',motion:'#d39aa8',film:'#6C5CE7',retro:'#E17055',digital:'#00B894',creative:'#FDCB6E',glitch:'#FD79A8'};

const FX_PRESETS = (() => {
    const edge = (vigIntensity,vigRadius,vigColor = '#000000') => ({vigIntensity,vigRadius,vigColor});
    const grit = (grainIntensity,grainSize = 9,grainColorMode = 'mono') => ({grainIntensity,grainSize,grainColorMode});
    const tone = (conValue,satValue,briValue = 0) => ({briValue,conValue,satValue});
    const range = (levelsInBlack,levelsInWhite,levelsGamma = 1,levelsOutBlack = 0,levelsOutWhite = 255) =>
        ({levelsInBlack,levelsInWhite,levelsGamma,levelsOutBlack,levelsOutWhite});
    const glow = (bloomIntensity,bloomRadius,bloomThreshold,bloomBlendMode = 'screen') =>
        ({bloomIntensity,bloomRadius,bloomThreshold,bloomSpread:55,bloomBlendMode,bloomExposure:100,bloomAnamorphic:false});
    const balance = (dark,mid,light) => ({colorbalShadowR:dark[0],colorbalShadowG:dark[1],colorbalShadowB:dark[2],
        colorbalMidR:mid[0],colorbalMidG:mid[1],colorbalMidB:mid[2],colorbalHiR:light[0],colorbalHiG:light[1],colorbalHiB:light[2]});
    const split = (x,rgbShiftIntensity,y = 0) => ({rgbShiftRX:x,rgbShiftRY:y,rgbShiftBX:-x,rgbShiftBY:-y,rgbShiftIntensity});
    const make = (category,name,desc,effects) => ({name,category,desc,effects});

    return {
        // ── MOTION ──
        vanishing_point: make('motion','Vanishing Point','You stay sharp, older yous step back down a hall',
            {depthecho:{echoDistance:68,echoDrift:'off',echoSpeed:45}}),
        body_atlas: make('motion','Body Atlas','A glowing cage turns around your whole body',
            {wireframe:{wireOpen:45,wireFrame:'body',wireRoom:22,wireInk:'#ffb347',wireGlow:'#f13a05'}}),
        gather: make('motion','Gather','You come apart into a turning globe, then return',
            {particlesphere:{sphereShape:'morph',sphereColorMode:'video',sphereDensity:9000,spherePointSize:1.3,sphereRotation:18,sphereRelief:18,
                sphereMorph:50,sphereScatter:25,sphereBreathe:'on',sphereBackground:'auto'}}),
        contour_map: make('motion','Contour Map','Your outline rises out of drifting ridges',
            {weather:{ridgeRelief:38,ridgeWave:30,ridgeBody:90,ridgeLow:'#2f86a8',ridgeHigh:'#ffd9a0'}}),
        four_moons: make('motion','Four Moons','Four glass moons, one for each corner',
            {tidepools:{poolSize:52,poolSpread:92,poolBend:68,poolCount:4}}),
        word_window: make('motion','Word Window','The video plays inside your word',
            {typeecho:{typeSpread:42,typeSize:78,typeCopies:3,typeWord:'HUES',typeFill:'picture',typeInk:'#ebd4a3',typeEcho:'#66ccca'}}),
        paper_sky: make('motion','Paper Sky','Bands of the picture slide over a warm horizon',
            {skyplanes:{planeGap:52,planeHorizon:50,planeCount:4,planeSpeed:35,planeFlow:'both',planeSky:'#265aa2',planeGlow:'#ffc285'}}),
        inner_room: make('motion','Inner Room','Windows inside windows, each a moment older',
            {deepcut:{cutSize:58,cutCount:5,cutDelay:300,cutMove:'still',cutFront:'off'}}),
        borrowed_time: make('motion','Borrowed Time','Your last few poses hang beside you',
            {gestures:{gestureSpread:46,gestureGap:150,gestureKey:'person'}}),
        carbon_study: make('motion','Carbon Study','A carbon copy with blue shadows trailing off',
            {bluecarbon:{carbonSpread:36,carbonTrail:4}}),
        low_skyline: make('motion','Low Skyline','The picture stands up as a small city',
            {cityblocks:{blockHeight:62,blockTilt:0,blockSway:'off'}}),
        petal_relay: make('motion','Petal Relay','Petals turn over in a wave from the middle',
            {petals:{petalTurn:35,petalSize:50,petalTint:60,petalInk:'#d9654a'}}),
        focus_pull: make('motion','Focus Pull','You stay clear, the room melts away',
            {aperture:{apertureRim:22,apertureOpen:62,apertureSoft:80,apertureFocus:'person',apertureX:50,apertureY:50}}),
        amber_contour: make('motion','Amber Contour','Gold lines slip away from your edges',
            {bricon:tone(96,55,-8),afterbloom:{bloomOffset:36,bloomWidth:38,bloomInk:'#f4af41'}}),
        heat_trace: make('motion','Heat Trace','Heat colours on you, a sound wave behind',
            {thermalwave:{waveTrace:58,waveTrail:35}}),
        offset_edition: make('motion','Offset Edition','Two inks, printed a little apart',
            {doubleprint:{plateGap:34,plateInk:45,plateAngle:0,plateWarm:'#e0584a',plateCool:'#3cc0ac'}}),
        liquid_delay: make('motion','Liquid Delay','Moments pour across the picture in waves',
            {timewarp:{timewarpMode:'delay',timewarpHistory:1.2,timewarpMap:'wave',timewarpDepth:52,timewarpSplit:30}}),
        slow_melt: make('motion','Slow Melt','Old colour follows you, then the picture clears',
            {datamosh:{datamoshStyle:'live',datamoshDrag:45,datamoshHold:1.4}}),
        long_shadow: make('motion','Long Shadow','You leave a trail, the room stays still',
            {feedback:{feedbackStyle:'subject',feedbackHalfLife:1.1,feedbackDrift:28},vignette:edge(35,62)}),
        ink_study: make('motion','Ink Study','Only the edges, drawn in ink on paper',
            {outline:{outlineWeight:38,outlineInk:'#231932',outlinePaper:'#e2d5c3'}}),

        // ── FILM ──
        noir: make('film','Noir','Deep greys with detail in dark hair',
            {duotone:{duoShadow:'#050506',duoHighlight:'#e4e1da',duoIntensity:100},levels:range(18,226,.92),vignette:edge(58,50),grain:grit(14)}),
        cyanotype: make('film','Cyanotype','Sun-printed blues on cream paper',
            {duotone:{duoShadow:'#06183f',duoHighlight:'#d3e4f2',duoIntensity:100},levels:range(8,255,.62),paperscan:{paperscanIntensity:22,paperscanFiber:3,paperscanWarmth:18},vignette:edge(38,58,'#04122c')}),
        kodachrome: make('film','Kodachrome','Rich reds and warm skin',
            {bricon:tone(116,126),colortemp:{colortempValue:16},colorbal:balance([4,-2,6],[6,0,-4],[8,3,-8]),grain:grit(12,8),vignette:edge(34,62,'#0a0500')}),
        bleach_bypass: make('film','Bleach Bypass','Silver and quiet, colour almost gone',
            {bricon:tone(136,32),levels:range(12,238,.95),colorbal:balance([-3,0,6],[0,0,0],[4,2,-3]),grain:grit(16),vignette:edge(44,56)}),
        polaroid: make('film','Polaroid','Soft, faded, a little warm',
            {colortemp:{colortempValue:24},levels:range(0,236,1.12,26,238),bricon:tone(88,78,4),bloom:glow(20,50,52),colorbal:balance([6,8,-6],[8,4,-4],[12,8,-10]),vignette:edge(42,56,'#1a0800')}),
        cinema_teal: make('film','Cinema Teal','Teal shadows, warm faces',
            {colorbal:balance([-14,10,26],[5,0,-2],[22,8,-14]),bricon:tone(112,108),levels:range(8,244,.96),vignette:edge(38,60,'#000505')}),
        super8: make('film','Super 8','Warm home movie with fine grain',
            {sepia:{sepiaIntensity:26,sepiaWarmth:28},levels:range(4,232,1.06,14,244),bloom:glow(20,45,50),grain:grit(26,14),vignette:edge(56,46,'#0a0500')}),
        film_halation: make('film','Film Halation','A red breath around the brightest edges',
            {bloom:glow(34,62,62),chroma:{chromaOffset:3,chromaMode:'radial'},colorbal:balance([2,0,6],[6,0,-3],[20,-2,-10]),grain:grit(14,8),vignette:edge(42,54,'#0a0000')}),
        lomography: make('film','Lomo','Bright colour, dark corners',
            {bricon:tone(122,134),colortemp:{colortempValue:8},colorbal:balance([-8,4,14],[4,2,-4],[12,6,-12]),vignette:edge(74,40),grain:grit(12,8)}),

        // ── RETRO ──
        vhs: make('retro','VHS','Soft tape colour, no rolling',
            {ntsc:{ntscChromaBleed:78,ntscInstability:12,ntscNoise:5,ntscRolling:false},rgbshift:split(5,68,1),bricon:tone(96,118,2),bloom:glow(18,45,52),vignette:edge(30,64)}),
        crt_retro: make('retro','CRT Monitor','Curved glass and a gentle glow',
            {bricon:tone(110,118),crt:{crtScanWeight:2,crtCurvature:52,crtGlow:62,crtChroma:6,crtStatic:0,crtPhosphor:'none'},vignette:edge(48,52)}),
        y2k_blue: make('retro','Y2K Blue','Icy early-web blue',
            {y2kblue:{y2kBlueShift:82,y2kGlow:34,y2kGrain:4},bricon:tone(108,100)}),
        gameboy: make('retro','Game Boy','Four greens on a tiny screen',
            {bricon:tone(118,100,4),pixel:{pixelSize:6,pixelMode:'square'},palette:{palettePreset:'gameboy',paletteIntensity:100}}),
        synthwave: make('retro','Synthwave','Night violet into hot pink',
            {gradmap:{gradColor1:'#0b0420',gradColor2:'#ffb3d9',gradColor3:'#b02a86',gradMidpoint:48,gradIntensity:82},bloom:glow(26,58,56),vignette:edge(42,54,'#0a001a')}),
        analog_tv: make('retro','Analog TV','A warm evening broadcast',
            {ntsc:{ntscChromaBleed:46,ntscInstability:8,ntscNoise:3,ntscRolling:false},crt:{crtScanWeight:1,crtCurvature:28,crtGlow:36,crtChroma:2,crtStatic:0,crtPhosphor:'none'},colortemp:{colortempValue:18},vignette:edge(44,54,'#050200')}),
        matrix: make('retro','Matrix','You, written in green letters',
            {levels:range(0,205,1.35),ascii:{asciiCellSize:12,asciiColorMode:'green',asciiCharSet:'katakana',asciiInvert:false,asciiContrast:125,asciiEdges:6},vignette:edge(34,58,'#000500')}),

        // ── DIGITAL ──
        led_matrix: make('digital','LED Wall','Big round lights with clear gaps',
            {bricon:tone(116,128),led:{ledCellSize:12,ledGap:3,ledGlow:34,ledBrightness:118,ledShape:'circle'}}),
        msx_ascii: make('digital','Terminal','Crisp green type on black',
            {levels:range(0,205,1.35),ascii:{asciiCellSize:9,asciiColorMode:'green',asciiCharSet:'classic',asciiInvert:false,asciiContrast:120,asciiEdges:6}}),
        halftone_print: make('digital','Halftone','Colour dots from an old newspaper',
            {bricon:tone(112,150,-14),halftone:{halfSpacing:7,halfColorMode:'color',halfAngle:22,halfContrast:48,halfSpread:0,halfShape:'circle',halfInkColor:'#000000',halfPaperColor:'#f5f0e8',halfInverted:false}}),
        pixel_art: make('digital','Pixel Art','Clean blocks, bright game colour',
            {bricon:tone(122,142,3),levels:range(8,242),pixel:{pixelSize:10,pixelMode:'square'}}),
        dither_1bit: make('digital','1-Bit Dither','Two tones in calm, larger dots',
            {levels:range(10,236,.92),dither:{ditherColorMode:'bw',ditherAlgorithm:'bayer4',ditherPalette:'bw',ditherColorCount:2,ditherPixelation:4,ditherStrength:88}}),
        rgb_hatch: make('digital','RGB Hatch','Hatched colour, slightly out of step',
            {levels:range(20,255,.5),colorbal:balance([-20,0,26],[0,0,0],[14,-6,-10]),rgbshift:split(7,80),halftone:{halfSpacing:9,halfColorMode:'color',halfAngle:45,halfContrast:60,halfSpread:0,halfShape:'square',halfInkColor:'#000000',halfPaperColor:'#ffffff',halfInverted:false}}),

        // ── CREATIVE ──
        thermal_cam: make('creative','Thermal Cam','Heat map in molten iron',
            {levels:range(8,238,.96),thermal:{thermalIntensity:100,thermalPalette:'iron'},vignette:edge(28,64)}),
        night_vision: make('creative','Night Vision','Clear green sight in the dark',
            {levels:range(4,220,1.12),thermal:{thermalIntensity:96,thermalPalette:'night'},bloom:glow(18,45,55),vignette:edge(64,46)}),
        neon_glow: make('creative','Neon Glow','Tubes of light along every edge',
            {bricon:tone(108,60,-34),afterbloom:{bloomOffset:4,bloomWidth:26,bloomInk:'#ff4f93'},vignette:edge(46,54)}),
        dreamy: make('creative','Dreamy','A clear face in soft warm air',
            {colortemp:{colortempValue:14},bloom:glow(30,72,48),bricon:tone(92,90,2),aperture:{apertureRim:10,apertureOpen:72,apertureSoft:46,apertureFocus:'person',apertureX:50,apertureY:50}}),
        psychedelic: make('creative','Psychedelic','Time ripples out from the middle in colour',
            {gradmap:{gradColor1:'#24106e',gradColor2:'#ffe873',gradColor3:'#ff4d80',gradMidpoint:50,gradIntensity:62},timewarp:{timewarpMode:'delay',timewarpHistory:1.6,timewarpMap:'radial',timewarpDepth:62,timewarpSplit:60}}),
        cross_process: make('creative','Cross Process','Wrong chemicals, lovely colours',
            {colorbal:balance([-24,18,36],[12,-6,-14],[30,18,-26]),bricon:tone(122,118,3),grain:grit(12,8),vignette:edge(40,56,'#050a00')}),
        orb: make('creative','ORB','One clear orb in a deep green haze',
            {duotone:{duoShadow:'#04140a',duoHighlight:'#b9ffd0',duoIntensity:62},aperture:{apertureRim:34,apertureOpen:44,apertureSoft:88,apertureFocus:'person',apertureX:50,apertureY:50},vignette:edge(56,48,'#000a04')}),
        underwater: make('creative','Underwater','Slow blue water with drifting lenses',
            {colorbal:balance([-26,8,36],[-14,10,22],[-8,14,18]),wave:{waveAmp:6,waveFreq:2,waveSpeed:.5,waveMode:'horizontal'},tidepools:{poolSize:30,poolSpread:88,poolBend:46,poolCount:5},vignette:edge(50,50,'#000a15')}),
        fisheye_warp: make('creative','Fisheye','Close and round, straight eyes',
            {curve:{curveIntensity:46,curveDirection:'fisheye',curveFringe:14},vignette:edge(48,52)}),
        cyberpunk: make('creative','Cyberpunk','Hot pink and cyan plates',
            {bricon:tone(114,100,-6),doubleprint:{plateGap:26,plateInk:26,plateAngle:18,plateWarm:'#ff2e88',plateCool:'#12b8e8'},vignette:edge(48,52,'#05000c')}),
        ink_wash: make('creative','Ink Wash','Soft black ink on warm paper',
            {levels:range(10,214,1.04),duotone:{duoShadow:'#14110f',duoHighlight:'#efe6d6',duoIntensity:100},blursharp:{blursharpAmount:-12},paperscan:{paperscanIntensity:34,paperscanFiber:4,paperscanWarmth:22},vignette:edge(22,70,'#2a2118')}),

        // ── GLITCH ──
        glitch_art: make('glitch','Glitch Art','Torn colour that holds, then slides with you',
            {rgbshift:split(6,75,2),glitch:{glitchIntensity:46,glitchFreq:30,glitchMode:'shift',glitchChannelShift:58,glitchBlockSize:62,glitchSeed:0,glitchSpeed:10},datamosh:{datamoshStyle:'live',datamoshDrag:52,datamoshHold:1}}),
        data_corrupt: make('glitch','Data Corrupt','Blocks of an older moment stay behind',
            {glitch:{glitchIntensity:42,glitchFreq:28,glitchMode:'corrupt',glitchChannelShift:50,glitchBlockSize:72,glitchSeed:0,glitchSpeed:8},datamosh:{datamoshStyle:'live',datamoshDrag:70,datamoshHold:1.8}}),
        pixel_drift: make('glitch','Pixel Drift','Pixels pulled along by your movement',
            {glitch:{glitchIntensity:48,glitchFreq:42,glitchMode:'drift',glitchChannelShift:36,glitchBlockSize:48,glitchSeed:0,glitchSpeed:10},datamosh:{datamoshStyle:'live',datamoshDrag:48,datamoshHold:1.6}}),
        tv_static: make('glitch','TV Static','A faint station, slow snow',
            {bricon:tone(96,14),grain:grit(52,15),ntsc:{ntscChromaBleed:55,ntscInstability:12,ntscNoise:6,ntscRolling:false},crt:{crtScanWeight:2,crtCurvature:30,crtGlow:40,crtChroma:3,crtStatic:0,crtPhosphor:'none'},vignette:edge(48,52)}),
        slice_n_dice: make('glitch','Slice & Dice','Six slices of you, sliding both ways',
            {skyplanes:{planeGap:30,planeHorizon:50,planeCount:6,planeSpeed:55,planeFlow:'both',planeSky:'#8d8d92',planeGlow:'#c9c4bd'}}),
        xerox_copy: make('glitch','Xerox Copy','A good photocopy on warm paper',
            {bricon:tone(112,0,-8),halftone:{halfSpacing:6,halfColorMode:'bw',halfAngle:45,halfContrast:60,halfSpread:0,halfShape:'circle',halfInkColor:'#1b1a1c',halfPaperColor:'#f1ece0',halfInverted:false},paperscan:{paperscanIntensity:40,paperscanFiber:4,paperscanWarmth:24}}),
        emboss_dirt: make('glitch','Emboss Dirt','Pressed into clay',
            {bricon:tone(108,45),emboss:{embossAngle:135,embossStrength:36,embossColor:true},duotone:{duoShadow:'#2a1c14',duoHighlight:'#e6cfae',duoIntensity:62}})
    };
})();
