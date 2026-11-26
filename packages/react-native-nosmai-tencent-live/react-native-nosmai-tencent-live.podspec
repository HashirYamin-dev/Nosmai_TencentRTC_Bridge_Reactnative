require 'json'
package = JSON.parse(File.read(File.join(__dir__, 'package.json')))

Pod::Spec.new do |s|
  s.name         = 'react-native-nosmai-tencent-live'
  s.version      = package['version']
  s.summary      = package['description']
  s.description  = <<-DESC
Feeds Nosmai's processed camera frames into Tencent RTC (TRTC) custom video capture,
so React Native apps can livestream Nosmai effects.
                   DESC
  s.homepage     = 'https://nosmai.com'
  s.license      = { :type => 'Proprietary', :text => 'Nosmai and the Tencent RTC SDK are governed by their own licenses.' }
  s.author       = { 'Nosmai' => 'admin@nosmai.com' }
  s.source       = { :path => '.' }
  s.platform     = :ios, '15.0'

  s.source_files = 'ios/**/*.{h,m}'
  s.private_header_files = 'ios/**/*.h'
  s.resource_bundles = {
    'react-native-nosmai-tencent-live_privacy' => ['ios/Resources/PrivacyInfo.xcprivacy']
  }

  s.dependency 'React-Core'
  # Same pod (and version) as @nosmai/react-native-effects-sdk: one copy of Nosmai in the app.
  s.dependency 'NosmaiCameraSDK', '3.0.7'
  # The version the Flutter sibling app resolved and ran on devices.
  s.dependency 'TXLiteAVSDK_Professional', '13.5.21355'

  s.frameworks = 'AVFoundation', 'CoreVideo', 'QuartzCore', 'UIKit', 'Accelerate'
  s.requires_arc = true
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
