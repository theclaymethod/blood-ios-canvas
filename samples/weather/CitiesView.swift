import SwiftUI

struct CitiesView: View {
    @Binding var selectedCity: String
    @Binding var useCelsius: Bool
    @Binding var activeTab: String

    var body: some View {
        ScrollView {
            VStack(spacing: 12) {
                HStack {
                    Text("Saved Cities")
                        .font(.title2)
                        .foregroundColor(.white)

                    Spacer()

                    if useCelsius {
                        Button(action: {
                            useCelsius = false
                        }) {
                            Text("Switch to °F")
                                .font(.caption)
                                .foregroundColor(.white)
                                .padding(8)
                                .background(Color.blue)
                                .cornerRadius(8)
                        }
                    } else {
                        Button(action: {
                            useCelsius = true
                        }) {
                            Text("Switch to °C")
                                .font(.caption)
                                .foregroundColor(.white)
                                .padding(8)
                                .background(Color.blue)
                                .cornerRadius(8)
                        }
                    }
                }
                .padding(4)

                Button(action: {
                    selectedCity = "San Francisco"
                    activeTab = "forecast"
                }) {
                    HStack {
                        VStack(spacing: 4) {
                            Text("San Francisco")
                                .font(.headline)
                                .foregroundColor(.white)
                            Text("Mostly Clear • 9:41 AM")
                                .font(.caption)
                                .foregroundColor(.gray)
                        }

                        Spacer()

                        Image(systemName: "sun.max.fill")
                            .font(.title2)
                            .foregroundColor(.yellow)

                        if useCelsius {
                            Text("18°C")
                                .font(.title)
                                .foregroundColor(.white)
                        } else {
                            Text("64°F")
                                .font(.title)
                                .foregroundColor(.white)
                        }
                    }
                    .padding(16)
                    .background(Color.indigo)
                    .cornerRadius(16)
                }

                Button(action: {
                    selectedCity = "Tokyo"
                    activeTab = "forecast"
                }) {
                    HStack {
                        VStack(spacing: 4) {
                            Text("Tokyo")
                                .font(.headline)
                                .foregroundColor(.white)
                            Text("Light Rain • 2:41 AM")
                                .font(.caption)
                                .foregroundColor(.gray)
                        }

                        Spacer()

                        Image(systemName: "cloud.rain.fill")
                            .font(.title2)
                            .foregroundColor(.cyan)

                        if useCelsius {
                            Text("14°C")
                                .font(.title)
                                .foregroundColor(.white)
                        } else {
                            Text("57°F")
                                .font(.title)
                                .foregroundColor(.white)
                        }
                    }
                    .padding(16)
                    .background(Color.indigo)
                    .cornerRadius(16)
                }

                Button(action: {
                    selectedCity = "Reykjavik"
                    activeTab = "forecast"
                }) {
                    HStack {
                        VStack(spacing: 4) {
                            Text("Reykjavik")
                                .font(.headline)
                                .foregroundColor(.white)
                            Text("Snow Showers • 5:41 PM")
                                .font(.caption)
                                .foregroundColor(.gray)
                        }

                        Spacer()

                        Image(systemName: "snowflake")
                            .font(.title2)
                            .foregroundColor(.cyan)

                        if useCelsius {
                            Text("-2°C")
                                .font(.title)
                                .foregroundColor(.white)
                        } else {
                            Text("28°F")
                                .font(.title)
                                .foregroundColor(.white)
                        }
                    }
                    .padding(16)
                    .background(Color.indigo)
                    .cornerRadius(16)
                }
            }
            .padding(16)
        }
    }
}
