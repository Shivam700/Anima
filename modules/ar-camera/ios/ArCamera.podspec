Pod::Spec.new do |s|
  s.name           = 'ArCamera'
  s.version        = '1.0.0'
  s.summary        = 'AR camera for Anima: world-tracked effects drawn over the live camera.'
  s.description    = 'Local Expo module wrapping ARKit world tracking and a RealityKit view.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  # Google MediaPipe face landmarks (3D) for faces seen by the back camera.
  s.dependency 'MediaPipeTasksVision', '1.0.1'
  s.frameworks = 'ARKit', 'RealityKit', 'AVFoundation', 'MetalPerformanceShaders', 'Vision', 'Speech'
  # Newer than the oldest iOS the app runs on (iOS 26).
  s.weak_frameworks = 'FoundationModels'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    # Optimized in development builds too: the effects go through millions of pixels, and without this
    # the fireball takes seconds to get ready.
    'SWIFT_OPTIMIZATION_LEVEL' => '-O',
  }

  s.source_files = '**/*.{h,m,mm,swift}'
  # Test 3D models (AI-generated, not committed; see .gitignore).
  s.resource_bundles = { 'ArCameraAssets' => ['assets/*.{usdz,png,jpg,json,task}'] }
end
